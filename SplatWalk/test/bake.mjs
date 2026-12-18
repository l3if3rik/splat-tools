// Exercise the shipped export loop with delayed Spark workers, without a GPU.
// node test/bake.mjs [build.html]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const sw = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = process.argv[2] || fs.readdirSync(sw).find(f => /^SplatWalk_v.*\.html$/.test(f));
const html = fs.readFileSync(path.resolve(sw, file), 'utf8').replace(/\r\n/g, '\n');
const start = html.indexOf('const bakeState =');
const end = html.indexOf('$("motionRec").onclick', start);
assert(start >= 0 && end > start, 'export test boundaries exist');
const code = html.slice(start, end).replace('await import("mp4-muxer")', 'await loadMuxer()');
const constants = [...html.matchAll(/const SETTLE_\w+ = [^;]+;/g)].map(m => m[0]).join('\n');

async function exercise({ ss = false, lod = false, fail = false, cancel = false, hidden = false, gpuError = 0, contextLost = false, failEncode = false, failQueue = false } = {}) {
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, {
      textContent: '', style: {}, classList: { toggle() {}, remove() {} },
    });
    return elements.get(id);
  };
  let tick = 0, pose = -1, readyPose = -2, lodPose = -2;
  const captured = [], frames = [], encoders = [], errors = [];
  const later = () => new Promise(resolve => setImmediate(() => { tick++; resolve(); }));
  const delay = async () => { for (let i = 0; i < 25; i++) await later(); };
  class Vector2 { constructor(x = 800, y = 600) { this.x = x; this.y = y; } }
  let lodPending = Promise.resolve();
  const spark = {
    autoUpdate: true, sorting: false, sortDirty: false, minSortIntervalMs: 50,
    updateTimeoutId: -1, sortTimeoutId: -1, renderSize: new Vector2(),
    lodWorker: null, enableDriveLod: true, lodDirty: false,
    async update() {
      // Like the vendored Spark: awaiting update during an existing sort does
      // not wait for that sort. LoD work is launched separately as well.
      if (this.sorting) return;
      if (fail && !this.autoUpdate) throw Error('worker failed');
      const requested = pose;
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
  const down = { getContext: () => ({ drawImage: src => { down.image = src.image; } }) };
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
    render() {
      if (spark.autoUpdate && readyPose !== pose) void spark.update();
      cv.image = readyPose === pose ? 'splats' : 'grid';
    },
  };
  class VideoFrame {
    constructor(src, options) { Object.assign(this, { image: src.image, ...options }); frames.push(this); }
    close() { this.closed = true; }
  }
  class VideoEncoder {
    static async isConfigSupported() { return { supported: true }; }
    constructor(callbacks) { this.callbacks = callbacks; this.state = 'unconfigured'; this.encodeQueueSize = 0; encoders.push(this); }
    configure() { this.state = 'configured'; if (failQueue) { this.encodeQueueSize = 9; setImmediate(() => this.callbacks.error(Error('queue failed'))); } }
    encode(frame) { if (failEncode) throw Error('encode failed'); captured.push({ image: frame.image, timestamp: frame.timestamp }); }
    async flush() {}
    close() { this.state = 'closed'; }
  }
  const context = vm.createContext({
    $, renderer, spark, cv, camera: { fov: 70, aspect: 4 / 3, updateProjectionMatrix() {}, updateMatrixWorld() {} },
    scene: { updateMatrixWorld() {} }, THREE: { Vector2 },
    cam: { pos: { clone: () => ({ toArray: () => [0, 0, 0] }) }, yaw: 0, pitch: 0 },
    applyPose(p) { pose = p.frame ?? -1; },
    shotGizmo: { visible: true }, takeGizmo: { visible: true },
    document: { hidden, body: { classList: { remove() {} } }, createElement: type => type === 'canvas' ? down : { click() {} } },
    window: { VideoEncoder }, VideoEncoder, VideoFrame, Blob,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    setTimeout: (fn, ms) => ms >= 1000 ? 0 : setImmediate(fn), clearTimeout() {},
    requestAnimationFrame: async cb => { await later(); cb(); },
    MessageChannel: class { constructor() { this.port1 = {}; this.port2 = { postMessage: async () => { await later(); this.port1.onmessage(); } }; } },
    performance: { now: () => tick }, console: { error: e => errors.push(e.message) },
    cancelWaypointReposition() {}, takePreview: null, motionRec: null,
    estimateJob: () => ({ w: 1920, h: 1080, ss, fps: 60, format: 'mp4', frames: 6, bytes: 100,
      groups: [{ name: 'test', items: [{ name: 'test', dur: 0.1, at: t => ({ frame: Math.round(t * 60) }) }] }] }),
    unitFrames: (u, fps) => Math.round(u.dur * fps),
    mp4Bitrate: () => 8e6, fmtBytes: String, fmtDur: String,
    setStatus() {}, confirm: () => true,
    loadMuxer: async () => ({ Muxer: class { constructor() { this.target = { buffer: new ArrayBuffer(1) }; } finalize() {} }, ArrayBufferTarget: class {} }),
  });
  vm.runInContext(constants + '\n' + code, context);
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
  assert.equal(vm.runInContext('bakeState.running', context), false, 'export lock released');
  assert(encoders.every(e => e.state === 'closed'), 'encoders closed on every exit');
  assert(frames.every(f => f.closed), 'VideoFrames closed');
  if (fail || failEncode || failQueue || gpuError || contextLost) {
    assert.equal($('bakeTitle').textContent, 'Render failed');
    const expected = fail ? 'worker failed' : failEncode ? 'encode failed' : failQueue ? 'queue failed' : contextLost ? 'GPU context was lost' : gpuError === 1285 ? 'GPU ran out of memory' : 'WebGL error';
    assert(errors.some(e => e.includes(expected)), `missing diagnostic: ${expected}`);
    assert($('bakeCur').textContent.includes('frame 1'), 'failure identifies frame and time');
  } else if (cancel) {
    assert.equal($('bakeTitle').textContent, 'Render cancelled');
    assert.equal(captured.length, 0, 'cancelled preparation is never captured');
  } else {
    assert.equal(captured.length, 6);
    assert(captured.every(f => f.image === 'splats'), 'export captured grid-only frames before Spark finished');
    assert.deepEqual(captured.map(f => f.timestamp), Array.from({ length: 6 }, (_, i) => Math.round(i * 1e6 / 60)));
  }
}

for (const options of [{}, { ss: true }, { ss: true, lod: true }, { hidden: true }, { cancel: true }, { fail: true }, { failEncode: true }, { failQueue: true }, { gpuError: 1285 }, { gpuError: 1282 }, { contextLost: true }]) {
  await exercise(options);
}
console.log('PASSED: export waits for delayed sorting/LoD, supersampling, timestamps, cancellation, GPU/encoder failures and cleanup');
