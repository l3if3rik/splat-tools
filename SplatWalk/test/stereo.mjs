// Check shipped SBS options and geometry against the vendored Three.js cameras.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sw = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = process.argv[2] || fs.readdirSync(sw).find(f => /^SplatWalk_v.*\.html$/.test(f));
const html = fs.readFileSync(path.resolve(sw, file), 'utf8').replace(/\r\n/g, '\n');
const THREE = await import(pathToFileURL(path.join(sw, 'vendor/three.core.js')));
const between = (a, b) => {
  const start = html.indexOf(a), end = html.indexOf(b, start);
  assert(start >= 0 && end > start, `missing shipped code: ${a}`);
  return html.slice(start, end);
};
const elements = new Map();
const $ = id => {
  if (!elements.has(id)) elements.set(id, {
    value: '', checked: false, disabled: false, textContent: '', listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
  });
  return elements.get(id);
};
Object.assign($('bakeRes'), { value: '1920x1080' });
Object.assign($('bakeFps'), { value: '60' });
Object.assign($('bakeFormat'), { value: 'mp4' });
Object.assign($('bakeEyeSep'), { value: '64' });
Object.assign($('bakeConvergence'), { value: '10' });
const scene = new THREE.Scene(), rig = new THREE.Group();
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.02, 1000);
scene.add(rig); rig.add(camera); camera.position.y = 1.6;
const context = vm.createContext({ $, THREE, scene, camera,
  targetName: () => 'test', currentEdit: () => null,
  estimateJob: () => ({ ...vm.runInContext('bakeOpts()', context), frames: 60, seconds: 1, bytes: 100, groups: [{}] }),
  fmtDur: String, fmtBytes: String,
});
vm.runInContext(between('const bakeOpts =', 'const mp4Bitrate =')
  + between('function updateEstimate()', 'const bakeState =')
  + between('function updateBakeEyes(', 'async function captureStereoFrame('), context);
const opts = () => vm.runInContext('bakeOpts()', context);
const error = () => vm.runInContext('bakeOptionsError(bakeOpts())', context);
const update = () => vm.runInContext('updateEstimate()', context);
const change = (id, checked) => { $(id).checked = checked; $(id).listeners.change(); };
update();
assert.equal(opts().stereoMode, 'none');
assert($('bakeEyeSep').disabled && $('bakeConvergence').disabled);
change('bakeFullSbs', true);
assert.equal(opts().w, 3840);
assert.equal(opts().eyeW, 1920);
assert(!$('bakeEyeSep').disabled && !$('bakeConvergence').disabled);
assert($('estimate').textContent.includes('3840 x 1080'));
change('bakeHalfSbs', true);
assert.equal($('bakeFullSbs').checked, false);
assert.equal(opts().stereoMode, 'half-sbs');
assert.equal(opts().w, 1920);
change('bakeFullSbs', true);
assert.equal($('bakeHalfSbs').checked, false);
change('bakeFullSbs', false);
assert.equal(opts().stereoMode, 'none');

change('bakeHalfSbs', true);
for (const [id, values] of [['bakeEyeSep', ['', '-1', '201', 'NaN', 'Infinity']], ['bakeConvergence', ['', '0', '0.09', '1001', 'NaN', 'Infinity']]]) {
  const saved = $(id).value;
  for (const value of values) {
    $(id).value = value; $(id).listeners.input();
    assert(error(), `reject ${id}=${value}`);
    assert($('bakeBtn').disabled);
    assert(!$('renderBtn').disabled, 'settings remain accessible to fix an invalid value');
  }
  $(id).value = saved;
}
for (const [ipd, convergence] of [['0', '0.1'], ['200', '1000'], ['63.5', '2.5']]) {
  $('bakeEyeSep').value = ipd; $('bakeConvergence').value = convergence;
  update(); assert.equal(error(), ''); assert(!$('bakeBtn').disabled);
}
$('bakeEyeSep').value = ''; change('bakeHalfSbs', false);
assert.equal(error(), '', 'inactive stereo inputs do not prevent 2D export');
assert(!$('bakeBtn').disabled);
$('bakeEyeSep').value = '64'; $('bakeConvergence').value = '10';
change('bakeFullSbs', true);

for (const resolution of ['1280x720', '1920x1080', '2560x1440', '3840x2160', '1080x1920', '1080x1080']) {
  $('bakeRes').value = resolution;
  const [w, h] = resolution.split('x').map(Number);
  for (const mode of ['full-sbs', 'half-sbs']) {
    change(mode === 'full-sbs' ? 'bakeFullSbs' : 'bakeHalfSbs', true);
    assert.equal(opts().eyeW, w); assert.equal(opts().eyeH, h);
    assert.equal(opts().w, mode === 'full-sbs' ? 2 * w : w); assert.equal(opts().h, h);
  }
}

const stereo = new THREE.StereoCamera();
context.stereo = stereo;
const near = (a, b, message) => assert(Math.abs(a - b) < 1e-9, `${message}: ${a} vs ${b}`);
for (const [yaw, pitch, fov] of [[0, 0, 70], [0.8, 0.2, 45], [-1.4, -0.4, 95]]) {
  rig.position.set(2, 0.5, 3); rig.rotation.y = yaw;
  camera.rotation.x = pitch; camera.fov = fov; camera.updateProjectionMatrix();
  const eyes = vm.runInContext('updateBakeEyes(stereo, camera, { eyeSeparation: 64, convergence: 10 })', context);
  const center = camera.getWorldPosition(new THREE.Vector3());
  const right = new THREE.Vector3(1, 0, 0).transformDirection(camera.matrixWorld);
  const leftPos = eyes[0].getWorldPosition(new THREE.Vector3());
  const rightPos = eyes[1].getWorldPosition(new THREE.Vector3());
  near(leftPos.distanceTo(rightPos), 0.064, 'eye separation survives Spark getters');
  near(leftPos.clone().sub(center).dot(right), -0.032, 'left eye local offset');
  near(rightPos.clone().sub(center).dot(right), 0.032, 'right eye local offset');
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const screen = center.clone().addScaledVector(forward, 10);
  near(screen.clone().project(eyes[0]).x, screen.clone().project(eyes[1]).x, 'zero parallax at convergence');
  const close = center.clone().addScaledVector(forward, 2);
  assert(close.clone().project(eyes[0]).x > close.clone().project(eyes[1]).x, 'near geometry has stereo disparity');
  near(close.clone().project(eyes[0]).y, close.clone().project(eyes[1]).y, 'no vertical disparity');
  for (const eye of eyes) {
    assert.equal(eye.fov, fov); assert.equal(eye.near, camera.near); assert.equal(eye.far, camera.far);
    const identity = new THREE.Matrix4().multiplyMatrices(eye.projectionMatrix, eye.projectionMatrixInverse);
    identity.elements.forEach((v, i) => near(v, i % 5 === 0 ? 1 : 0, 'projection inverse'));
  }
}
const zeroEyes = vm.runInContext('updateBakeEyes(stereo, camera, { eyeSeparation: 0, convergence: 2.5 })', context);
assert.deepEqual(zeroEyes[0].matrixWorld.elements, zeroEyes[1].matrixWorld.elements);
assert.deepEqual(zeroEyes[0].projectionMatrix.elements, zeroEyes[1].projectionMatrix.elements);
console.log('PASSED: SBS controls, validation, all resolutions, rotated eye positions, projection matrices and convergence');
