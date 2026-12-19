// Exercise the shipped format detection and encoding, including silent PNG fallback.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const sw = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = process.argv[2] || fs.readdirSync(sw).find(f => /^SplatWalk_v.*\.html$/.test(f));
const html = fs.readFileSync(path.resolve(sw, file), 'utf8').replace(/\r\n/g, '\n');
function between(a, b) {
  const start = html.indexOf(a), end = html.indexOf(b, start);
  assert(start >= 0 && end > start);
  return html.slice(start, end);
}
const code = between('const SNAPSHOT_FORMATS =', 'bindStereoOptions("snap"');
for (const supported of [['image/png'], ['image/png', 'image/jpeg'], ['image/png', 'image/jpeg', 'image/webp'], []]) {
  const elements = new Map(), calls = [];
  const $ = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', checked: false, disabled: false,
      replaceChildren(...options) { this.options = options; },
    });
    return elements.get(id);
  };
  $('snapRes').value = '1920x1080'; $('snapSS').value = '2';
  $('snapFormat').value = 'png';
  const canvases = [];
  const document = { createElement(type) {
    if (type !== 'canvas') return {};
    const canvas = { toBlob(cb, mime, quality) {
      calls.push({ mime, quality });
      queueMicrotask(() => cb(supported.length ? { type: supported.includes(mime) ? mime : 'image/png' } : null));
    } };
    canvases.push(canvas); return canvas;
  } };
  const context = vm.createContext({ $, document,
    stereoOptions: (prefix, w, h) => ({ w, h, eyeW: w, eyeH: h, stereoMode: 'none' }),
    stereoLabel: () => '2D', bakeOptionsError: () => '',
  });
  vm.runInContext(between('const toBlob =', 'const pad =') + code, context);
  vm.runInContext('refreshSnapshot()', context);
  assert($('snapSave').disabled, 'disabled while detection is pending');
  assert($('snapEstimate').textContent.includes('Checking'));
  const pending = vm.runInContext('loadSnapshotFormats()', context);
  assert.equal(vm.runInContext('loadSnapshotFormats()', context), pending, 'probe promise cached');
  await pending;
  assert.deepEqual($('snapFormat').options.map(f => f.value), supported.map(m => m.split('/')[1]));
  assert.equal($('snapFormatRow').hidden, supported.length < 2);
  assert.equal(calls.length, 3, 'all encoders probed once');
  assert(calls.every(c => c.quality === 0.92));
  assert(canvases.every(c => c.width === 0 && c.height === 0), 'probe released');
  assert.equal($('snapSave').disabled, !supported.length);
  if (!supported.length) continue;
  assert.equal($('snapFormat').value, 'png');
  for (const format of $('snapFormat').options) {
    $('snapFormat').value = format.value;
    vm.runInContext('refreshSnapshot()', context);
    assert($('snapEstimate').textContent.startsWith(format.textContent));
    assert.equal(vm.runInContext('snapshotOptions().format.mime', context), 'image/' + format.value);
    assert.equal(vm.runInContext('snapshotOptions().format.ext', context), format.value === 'jpeg' ? 'jpg' : format.value);
    await vm.runInContext('loadSnapshotFormats()', context);
    assert.equal($('snapFormat').value, format.value, 'selection survives repeated opens');
    assert.equal(calls.length, 3, 'no repeated probes');
  }
  const o = vm.runInContext('snapshotOptions()', context);
  context.format = o.format;
  for (const type of [null, 'image/unsupported']) {
    context.output = { toBlob(cb) { cb(type ? { type } : null); } };
    await assert.rejects(vm.runInContext('encodeSnapshot(output, format)', context),
      type ? /could not encode/ : /creation failed/);
  }
  context.output = { toBlob(cb) { cb({ type: o.format.mime }); } };
  assert.equal((await vm.runInContext('encodeSnapshot(output, format)', context)).type, o.format.mime);
}
console.log('PASSED: snapshot format capabilities, defaults, caching, UI visibility, quality and encoder failures');
