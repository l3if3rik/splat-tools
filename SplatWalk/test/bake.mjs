// Exercise the shipped export loop with delayed Spark workers, without a GPU.
// node test/bake.mjs [build.html]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sw = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const THREE = await import(pathToFileURL(path.join(sw, 'vendor/three.core.js')));
const file = process.argv[2] || fs.readdirSync(sw).find(f => /^SplatWalk_v.*\.html$/.test(f));
const html = fs.readFileSync(path.resolve(sw, file), 'utf8').replace(/\r\n/g, '\n');
const start = html.indexOf('const bakeState =');
const end = html.indexOf('$("motionRec").onclick', start);
assert(start >= 0 && end > start, 'export test boundaries exist');
const code = html.slice(start, end).replace('await import("mp4-muxer")', 'await loadMuxer()');
const constants = [...html.matchAll(/const SETTLE_\w+ = [^;]+;/g)].map(m => m[0]).join('\n');
const optionsCode = html.slice(html.indexOf('function bakeOptionsError('), html.indexOf('const mp4Bitrate ='));

async function exercise({ ss = false, stereoMode = 'none', format = 'mp4', lod = false, fail = false, cancel = false, cancelBetweenEyes = false, hidden = false, gpuError = 0, contextLost = false, failEncode = false, failQueue = false, noCodec = false, resume = false } = {}) {
  const stereo = stereoMode !== 'none';
  const outputWidth = stereoMode === 'full-sbs' ? 3840 : 1920;
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, {
      textContent: '', style: {}, classList: { toggle() {}, remove() {} },
    });
    return elements.get(id);
  };
  let tick = 0, pose = -1, readyPose = -2, lodPose = -2;
  const captured = [], frames = [], encoders = [], errors = [], draws = [], configs = [], folders = [], downloads = [];
  const camera = new THREE.PerspectiveCamera(70, 4 / 3, 0.02, 1000);
  camera.position.set(2, 1.6, 3);
  camera.rotation.set(0.2, 0.8, 0);
  camera.focus = 7;
  camera.updateMatrixWorld(true);
  const centerPos = camera.position.clone();
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const eyeOf = view => view === camera ? 'center' : view.getWorldPosition(new THREE.Vector3()).sub(centerPos).dot(right) < 0 ? 'left' : 'right';
  const poseKey = view => `${pose}:${eyeOf(view)}`;
  const later = () => new Promise(resolve => setImmediate(() => { tick++; resolve(); }));
  const delay = async () => { for (let i = 0; i < 25; i++) await later(); };
  class Vector2 { constructor(x = 800, y = 600) { this.x = x; this.y = y; } }
  let lodPending = Promise.resolve();
  const spark = {
    autoUpdate: true, sorting: false, sortDirty: false, minSortIntervalMs: 50,
    updateTimeoutId: -1, sortTimeoutId: -1, renderSize: new Vector2(),
    lodWorker: null, enableDriveLod: true, lodDirty: false,
    async update({ camera: view = camera } = {}) {
      // Like the vendored Spark: awaiting update during an existing sort does
      // not wait for that sort. LoD work is launched separately as well.
      if (this.sorting) return;
      if (fail && !this.autoUpdate) throw Error('worker failed');
      const requested = poseKey(view);
      const selectedLod = lodPose;
      if (lod && lodPose !== requested && !this.lodDirty) {
        this.lodDirty = true;
        const selection = this.lastLod = {};
        lodPending = delay().then(() => { lodPose = requested; this.currentLod = selection; this.lodDirty = false; });
        this.lodWorker = { exclusive: async cb => { await lodPending; return cb(); }, queue: [] };
        lodPending.then(() => { this.lodWorker.queue = null; });
      }
      this.sorting = true;
      await delay();
      readyPose = !lod || selectedLod === requested ? requested : -2;
      this.sorting = false;
    },
  };
  const cv = { image: 'grid', width: 1200, height: 900 };
  const down = { slots: [], getContext: () => ({ drawImage(src, x, y, w, h) {
    const image = structuredClone(src.image);
    draws.push({ image, x, y, w, h, bufferWidth: cv.width, bufferHeight: cv.height });
    if (stereo) {
      down.slots[x === 0 ? 0 : 1] = image;
      down.image = structuredClone(down.slots);
    } else down.image = image;
    if (cancelBetweenEyes && x === 0) vm.runInContext('bakeState.cancel = true', context);
  } }), toBlob(cb, mime) { cb({ size: 123, image: structuredClone(down.image), width: down.width, height: down.height, mime }); } };
  let pixelRatio = 1.5, size = new Vector2();
  let maxBufferPixels = cv.width * cv.height;
  function resizeBuffer() {
    cv.width = size.x * pixelRatio; cv.height = size.y * pixelRatio;
    maxBufferPixels = Math.max(maxBufferPixels, cv.width * cv.height);
  }
  const renderer = {
    getPixelRatio: () => pixelRatio, setPixelRatio: v => { pixelRatio = v; resizeBuffer(); },
    getSize: v => Object.assign(v, size),
    setSize(w, h) { size = new Vector2(w, h); resizeBuffer(); },
    getDrawingBufferSize: v => Object.assign(v, { x: cv.width, y: cv.height }),
    getContext: () => ({ isContextLost: () => contextLost, getError: () => gpuError, NO_ERROR: 0, OUT_OF_MEMORY: 1285 }),
    render(scene, view = camera) {
      if (spark.autoUpdate && readyPose !== poseKey(view)) void spark.update({ camera: view });
      cv.image = { content: readyPose === poseKey(view) ? 'splats' : 'grid', eye: eyeOf(view), frame: pose, time: spark.time };
    },
  };
  class VideoFrame {
    constructor(src, options) { Object.assign(this, { image: structuredClone(src.image), width: src.width, height: src.height, ...options }); frames.push(this); }
    close() { this.closed = true; }
  }
  class VideoEncoder {
    static async isConfigSupported(config) { configs.push(config); return { supported: !noCodec }; }
    constructor(callbacks) { this.callbacks = callbacks; this.state = 'unconfigured'; this.encodeQueueSize = 0; encoders.push(this); }
    configure(config) { configs.push(config); this.state = 'configured'; if (failQueue) { this.encodeQueueSize = 9; setImmediate(() => this.callbacks.error(Error('queue failed'))); } }
    encode(frame) { if (failEncode) throw Error('encode failed'); captured.push({ image: frame.image, width: frame.width, height: frame.height, timestamp: frame.timestamp }); }
    async flush() {}
    close() { this.state = 'closed'; }
  }
  const context = vm.createContext({
    $, renderer, spark, cv, camera,
    scene: { updateMatrixWorld() {} }, THREE,
    cam: { pos: { clone: () => ({ toArray: () => [0, 0, 0] }) }, yaw: 0, pitch: 0 },
    applyPose(p) { pose = p.frame ?? -1; },
    shotGizmo: { visible: true }, takeGizmo: { visible: true },
    document: { hidden, body: { classList: { remove() {} } }, createElement: type => type === 'canvas' ? down : { click() { downloads.push(this.download); } } },
    window: { VideoEncoder, showDirectoryPicker: async () => ({ getDirectoryHandle: async name => {
      folders.push(name);
      return { getFileHandle: async (fname, options) => {
        if (!options?.create) { if (resume && fname.includes('00001')) return { getFile: async () => ({ size: 123 }) }; throw Error('missing'); }
        return { createWritable: async () => ({ write: async blob => captured.push(blob), close: async () => {} }) };
      } };
    } }) }, VideoEncoder, VideoFrame, Blob,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    setTimeout: (fn, ms) => ms >= 1000 ? 0 : setImmediate(fn), clearTimeout() {},
    requestAnimationFrame: async cb => { await later(); cb(); },
    MessageChannel: class { constructor() { this.port1 = {}; this.port2 = { postMessage: async () => { await later(); this.port1.onmessage(); } }; } },
    performance: { now: () => tick }, console: { error: e => errors.push(e.message) },
    cancelWaypointReposition() {}, takePreview: null, motionRec: null,
    estimateJob: () => ({ w: outputWidth, h: 1080, eyeW: 1920, eyeH: 1080, stereoMode, eyeSeparation: 64, convergence: 10, ss, fps: 60, format, frames: 6, bytes: 100,
      groups: [{ name: 'test', items: [{ name: 'test', dur: 0.1, at: t => ({ frame: Math.round(t * 60) }) }] }] }),
    unitFrames: (u, fps) => Math.round(u.dur * fps),
    mp4Bitrate: () => 8e6, fmtBytes: String, fmtDur: String,
    setStatus() {}, confirm: () => true,
    loadMuxer: async () => ({ Muxer: class { constructor() { this.target = { buffer: new ArrayBuffer(1) }; } finalize() {} }, ArrayBufferTarget: class {} }),
  });
  vm.runInContext(constants + '\n' + optionsCode + '\n' + code, context);
  // A preview sort may already be running when Render is pressed.
  void spark.update();
  if (cancel) setImmediate(() => vm.runInContext('bakeState.cancel = true', context));
  await vm.runInContext('runBake()', context);
  // Let any mock preview work finish, keeping scenarios independent.
  await delay();
  assert.equal(pixelRatio, 1.5, 'pixel ratio restored');
  assert.deepEqual({ x: size.x, y: size.y }, { x: 800, y: 600 }, 'viewport restored');
  assert.equal(cv.width, 1200, 'drawing buffer restored with the original pixel ratio');
  assert(maxBufferPixels <= 1920 * 1080 * (ss ? 4 : 1), 'restoration allocated a buffer larger than the export');
  assert.equal(spark.autoUpdate, true, 'automatic preview updates restored');
  assert.equal(spark.minSortIntervalMs, 50, 'preview sort throttling restored');
  assert.equal(spark.time, undefined, 'scene clock restored');
  assert.equal(camera.focus, 7, 'camera convergence restored');
  assert.equal(camera.aspect, 4 / 3, 'camera aspect restored');
  assert.equal(down.width, 1, 'composition buffer released');
  assert.equal(vm.runInContext('bakeState.running', context), false, 'export lock released');
  assert(encoders.every(e => e.state === 'closed'), 'encoders closed on every exit');
  assert(frames.every(f => f.closed), 'VideoFrames closed');
  if (fail || failEncode || failQueue || gpuError || contextLost || noCodec) {
    assert.equal($('bakeTitle').textContent, 'Render failed');
    const expected = fail ? 'worker failed' : failEncode ? 'encode failed' : failQueue ? 'queue failed' : noCodec ? `No H.264 encoder for ${outputWidth}x1080` : contextLost ? 'GPU context was lost' : gpuError === 1285 ? 'GPU ran out of memory' : 'WebGL error';
    assert(errors.some(e => e.includes(expected)), `missing diagnostic: ${expected}`);
    if (!noCodec) assert($('bakeCur').textContent.includes('frame 1'), 'failure identifies frame and time');
    else assert.equal(draws.length, 0, 'unsupported codec fails before rendering');
  } else if (cancel || cancelBetweenEyes) {
    assert.equal($('bakeTitle').textContent, 'Render cancelled');
    assert.equal(captured.length, 0, 'cancelled preparation is never captured');
  } else {
    assert.equal(captured.length, resume ? 5 : 6);
    assert(captured.every(f => f.width === outputWidth && f.height === 1080), 'capture has final output dimensions');
    if (stereo) {
      for (const f of captured) {
        assert.equal(f.image.length, 2);
        assert.deepEqual(f.image.map(eye => eye.eye), ['left', 'right'], 'eyes ordered left to right');
        assert(f.image.every(eye => eye.content === 'splats'), 'each eye waits for its own sorting and LoD');
        assert.equal(f.image[0].frame, f.image[1].frame, 'both eyes sample the same pose');
        assert.equal(f.image[0].time, f.image[1].time, 'both eyes use the same scene clock');
      }
      assert(draws.every(d => d.w === outputWidth / 2 && d.h === 1080), 'each eye fits its SBS slot');
      assert(draws.every(d => d.bufferWidth === 1920 * (ss ? 2 : 1)), 'Half SBS is squeezed after rendering at the proper aspect');
    } else assert(captured.every(f => f.image.content === 'splats'), 'export waits for Spark');
    if (format === 'mp4') {
      assert.deepEqual(captured.map(f => f.timestamp), Array.from({ length: 6 }, (_, i) => Math.round(i * 1e6 / 60)));
      assert(configs.every(c => c.width === outputWidth && c.height === 1080), 'encoder uses final dimensions');
      assert.deepEqual(downloads, [stereo ? `test_${stereoMode}_ipd64mm_conv10m.mp4` : 'test.mp4']);
    } else assert.deepEqual(folders, [`test_${stereoMode}_ipd64mm_conv10m`]);
  }
}

for (const options of [{}, { ss: true }, { ss: true, lod: true }, { hidden: true }, { cancel: true }, { fail: true }, { failEncode: true }, { failQueue: true }, { gpuError: 1285 }, { gpuError: 1282 }, { contextLost: true }]) {
  await exercise(options);
}
for (const stereoMode of ['full-sbs', 'half-sbs']) {
  for (const options of [{}, { ss: true, lod: true }, { hidden: true }, { cancelBetweenEyes: true }, { fail: true }, { failEncode: true }, { gpuError: 1285 }, { noCodec: true }, { format: 'png' }, { format: 'jpg', ss: true, resume: true }]) {
    await exercise({ stereoMode, ...options });
  }
}
console.log('PASSED: mono/SBS export, per-eye sorting/LoD, composition, MP4/sequences, timestamps, cancellation, GPU/encoder failures and cleanup');
