// Exercise the shipped waypoint authoring and preview player without WebGL.
// node test/waypoints.mjs [build.html]
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const sw = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = process.argv[2] || fs.readdirSync(sw).filter(f => /^SplatWalk_v.*\.html$/.test(f)).sort().pop();
const html = fs.readFileSync(path.resolve(sw, file), "utf8").replace(/\r\n/g, "\n");
const between = (a, b) => {
  const start = html.indexOf(a), end = html.indexOf(b, start + a.length);
  assert(start >= 0 && end > start, `missing test boundary: ${a}`);
  return html.slice(start, end);
};
const ctx = vm.createContext({ assert, console });
vm.runInContext(`
  const structuredClone = value => JSON.parse(JSON.stringify(value));
  let now = 1000, dirty = false, saved = null, pose = null, status = "", seq = 0;
  const performance = { now: () => now };
  const listeners = {};
  function addEventListener(type, handler) { (listeners[type] ||= []).push(handler); }
  const classes = () => ({ values: new Set(),
    toggle(name, on) { on ??= !this.values.has(name); on ? this.values.add(name) : this.values.delete(name); return on; },
    contains(name) { return this.values.has(name); }, remove(name) { this.values.delete(name); },
    add(name) { this.values.add(name); }
  });
  const document = { body: { classList: classes() } }, window = {};
  const elements = new Map();
  function $(id) {
    if (!elements.has(id)) elements.set(id, {
      value: "0", disabled: false, style: {}, textContent: "", options: [],
      classList: classes(), listeners: {}, lastChild: {},
      addEventListener(type, handler) { this.listeners[type] = handler; },
      querySelectorAll() { return this.chips || []; },
      setAttribute(key, value) { this[key] = value; },
      click() { if (!this.disabled) this.onclick?.(); },
      set innerHTML(value) {
        this.html = value;
        this.chips = [...value.matchAll(/<span class="wp">/g)].map(() => ({ classList: classes() }));
        this.options = [...value.matchAll(/<option value="([^"]*)">/g)].map(m => m[1]);
        this.value = this.options[0] || "";
      },
      get innerHTML() { return this.html || ""; }
    });
    return elements.get(id);
  }
  const round4 = v => Math.round(v * 1e4) / 1e4;
  const uuid = () => "test-" + ++seq;
  const shot = { points: [], duration: 12, loop: false, at: -1 };
  const camera = { fov: 60 };
  const vector = () => ({ value: [0, 0, 0], toArray() { return this.value.slice(); },
    fromArray(p) { this.value = p.slice(); return this; } });
  const cam = { pos: vector(), tPos: vector(), yaw: 0, pitch: 0 };
  const THREE = { Vector3: class { fromArray(p) { return p; } }, CatmullRomCurve3: class {} };
  const cine = { mode: "free" }, orbit = { speed: 0 };
  const orbitSweepDeg = () => 360, orbitStartDeg = () => 0, setOrbitChrome = () => {};
  const setOrbitTargetFromView = () => {};
  const bakeState = { running: false }, recorder = null;
  const clock = { t: 0, dur: 0 };
  const state = { items: [], projectName: "test", start: {} };
  const APP_NAME = "SplatWalk", APP_VERSION = "test", LS_CURRENT = "test";
  const localStorage = { setItem() {} };
  const idbPut = async (_, __, value) => { saved = structuredClone(value); };
  const idbGet = async () => structuredClone(saved);
  const refreshProjectList = async () => {};
  function clearScene() {}
  function applyStartPoint() {}
  function renderItems() {}
  let tlSel = null, tlSig = "", propsFocus = "clip";
  function setStatus(s) { status = s; }
  function applyPose(p) { pose = structuredClone(p); }
  function markDirty() { dirty = true; }
  function rebuildShotGizmo() {}
  function renderTimeline() {}
  function renderProps() {}
  function stopRecording() {}
  function tlPlayheadAt(t, dur) { clock.t = t; clock.dur = dur; }
  const esc = s => s, slug = s => s, fmtDur = String, fmtBytes = String;
  const bakeOpts = () => ({ fps: 24, stereoMode: "none", w: 1920, h: 1080 }), bytesPerFrame = () => 100;
  const unitFrames = (u, fps) => Math.max(1, Math.round(u.dur * fps));
  const takeUnit = t => ({ name: t.name, dur: takeDuration(t), at: x => sampleTake(t, x) });
`, ctx);

for (const code of [
  between("function bakeOptionsError(", "const mp4Bitrate ="),
  between("const sources = [];", "// Take list UI").replace(/\/\/ -+\s*$/, ""),
  between("let repositionWaypoint = null;", "// A waypoint you cannot see"),
  between("function goToWaypoint(i)", "// The chips used to be"),
  between("const STRIP_MAX =", "function buildShotCurve()"),
  between("function buildShotCurve()", "function sampleScalars("),
  between("let waypointSeq = 0;", "function takeToWaypoints("),
  between("const previewDur =", "// Undo"),
  between("const UNDO_MAX =", "// What the timeline is driving"),
  between('let tlTarget = "";', "// The timeline body:"),
  between("function renderGroups()", '// The bake'),
  between("function updateCineUi()", '$("cineSmooth").oninput'),
  between("function projectToJson()", "let autosaveTimer ="),
  between("async function saveProject(", "async function loadProject("),
  between("async function loadProject(", "function applyStartPoint()"),
  between('$("shotDuration").onchange', "// Capture writes"),
  between('$("shotAdd").onclick', '$("shotDuration").onchange'),
  between('$("cineOrbit").onclick', '$("orbitSpeed").oninput'),
  between('addEventListener("keydown", (e) => {\n  // Cancelling', 'function togglePanel()'),
  between("function startRecording()", "function stopRecording()"),
  between("function escapeHatch()", "// Anchored to the button"),
]) vm.runInContext(code, ctx);
vm.runInContext(`
  // Keep the actual transport refresh and waypoint UI, with take-list DOM stubbed.
  function updateTakeUi() { updateTlTarget(); updateCineUi(); }
  applyPose = p => { pose = structuredClone(p); };
`, ctx);

const run = code => vm.runInContext(code, ctx);
run(`
  const points = [
    { pos: [0, 1, 0], yaw: 3, pitch: 0.1 },
    { pos: [1, 2, 0], yaw: -3.1, pitch: 0.2 },
    { pos: [5, 1, 3], yaw: -2.7, pitch: -0.1 },
  ];
  function reset(loop = false, p = points) {
    cancelWaypointReposition();
    stopWaypointPreview();
    sources.length = takes.length = edits.length = undoStack.length = redoStack.length = 0;
    shot.points = structuredClone(p); shot.loop = loop; shot.duration = 12; shot.at = -1;
    tlTarget = ""; takePreview = null; dirty = false; clock.t = 0; clock.dur = 0;
    now += 1000; lastUndoLabel = "";
    updateCineUi();
  }
  reset();
  shot.points = []; updateCineUi(); assert.equal($("wpPreview").disabled, true);
  previewWaypoints(); assert.equal(takePreview, null);
  shot.points = [points[0]]; updateCineUi(); assert.equal($("wpPreview").disabled, true);
  previewWaypoints(); assert.equal(takePreview, null);
  reset(); assert.equal($("wpPreview").disabled, false);
  motionRec = {}; updateCineUi(); previewWaypoints();
  assert.equal($("wpPreview").disabled, true); assert.equal(takePreview, null);
  motionRec = null; bakeState.running = true; updateCineUi(); previewWaypoints();
  assert.equal($("wpPreview").disabled, true); assert.equal(takePreview, null);
  bakeState.running = false;

  // A private preview is identical to the move later persisted by Save as take.
  for (const loop of [false, true]) {
    reset(loop);
    const before = JSON.stringify(projectToJson().shot);
    cine.mode = "orbit";
    previewWaypoints();
    const draft = takePreview.take, duration = previewDur();
    assert.equal(cine.mode, "free");
    assert.equal(sources.length, 0); assert.equal(takes.length, 0);
    assert.equal(undoStack.length, 0); assert.equal(dirty, false);
    assert.equal(JSON.stringify(projectToJson().shot), before);
    assert.equal(snapshot().tlTarget, "");
    assert.equal(snapshot().sources.length, 0);
    assert.equal($("tlTarget").value, "waypoint-preview");
    assert.equal($("wpPreview").textContent, "Stop preview");
    assert.equal($("tpScrub").disabled, false);
    assert.equal($("bakeBtn").disabled, true); assert.equal($("renderBtn").disabled, true);
    assert.equal(renderGroups().length, 0);
    const poses = Array.from({ length: 41 }, (_, i) => sampleTake(draft, i / 40 * duration));
    waypointsToTake();
    assert.equal(isWaypointPreview(), false);
    assert.equal(takes.length, 1); assert.equal(sources.length, 1);
    assert.equal(takeDuration(takes[0]), duration);
    poses.forEach((p, i) => assert.deepEqual(sampleTake(takes[0], i / 40 * duration), p));
    assert.equal(shot.points.length, 0);
    assert.equal($("renderBtn").disabled, false);
  }

  // Transport clocks, scrubbing, marker times, home and stopping share one player.
  reset(); previewWaypoints();
  now += 3000; updatePreview(); updateTransportClock();
  assert.equal(clock.t, 3); assert.equal($("tpScrub").value, 250);
  $("tpScrub").oninput({ target: { value: 500 } }); updatePreview();
  assert.deepEqual(pose, sampleTake(takePreview.take, 6));
  goToWaypoint(1); updatePreview();
  assert.deepEqual(pose, sampleTake(takePreview.take, stripChips[1].time));
  assert.equal(shot.at, 1);
  $("tpHome").onclick(); updatePreview(); assert.deepEqual(pose, sampleTake(takePreview.take, 0));
  const stoppedPose = structuredClone(pose);
  $("tpPlay").onclick(); assert.equal(isWaypointPreview(), false);
  assert.deepEqual(pose, stoppedPose); assert.equal($("wpPreview").textContent, "Preview");
  assert.equal($("tpPlay").disabled, true);
  assert.equal(undoStack.length, 0); assert.equal(dirty, false);
  previewWaypoints(); updateTransportClock(); assert.equal(clock.t, 0);
  escapeHatch(); assert.equal(isWaypointPreview(), false);

  // End/stop restore the prior selection, and looping never creates another player.
  reset(); waypointsToTake();
  const selected = tlTarget, existing = takes[0];
  shot.points = structuredClone(points);
  previewTake(existing); assert.equal(takePreview.take, existing);
  previewWaypoints(); assert.equal(tlTarget, selected);
  now += 13000; updatePreview();
  assert.equal(takePreview, null); assert.equal(tlTarget, selected);
  assert.equal($("tlTarget").value, selected);
  previewWaypoints(); previewTake(existing);
  assert.equal(isWaypointPreview(), false); assert.equal(takePreview.take, existing);
  previewWaypoints(); $("tlTarget").onchange({ target: { value: selected } });
  assert.equal(takePreview, null); assert.equal(tlTarget, selected);
  const ed = newEdit("Assembly"); addBlock(ed, existing);
  for (const target of ["edit:" + ed.id, "all"]) {
    if (target === "all") takes.push({ ...existing, id: "second" });
    tlTarget = target; updateTakeUi();
    previewWaypoints();
    assert.equal(renderGroups().length, 0);
    previewWaypoints();
    assert.equal(tlTarget, target); assert.equal($("tlTarget").value, target);
    assert(renderGroups().length > 0);
  }
  reset(true); previewWaypoints();
  now += previewDur() * 2500; updatePreview();
  assert.equal(isWaypointPreview(), true);
  assert(pose.pos.every(Number.isFinite));

  // Duplicate boundary poses and stationary paths still have finite chip times.
  for (const loop of [false, true]) for (const p of [
    [points[0], points[0], points[1], points[2], points[2]],
    [points[0], points[0], points[0]],
  ]) {
    reset(loop, p); previewWaypoints();
    assert(stripChips.every(c => Number.isFinite(c.time)));
    assert.equal(stripChips.length, p.length);
    goToWaypoint(p.length - 1); updatePreview();
    assert(pose.pos.every(Number.isFinite));
  }

  for (const change of [
    () => addWaypoint(), () => deleteWaypoint(1), () => clearShot(),
    () => $("shotDuration").onchange({ target: { value: 8 } }),
    () => $("shotLoop").onchange({ target: { checked: true } }),
    () => undo(), () => redo(),
  ]) {
    reset(); previewWaypoints(); change(); assert.equal(isWaypointPreview(), false);
  }
  reset(); previewWaypoints();
`);
await run("saveProject(false)");
run(`
  assert.equal(isWaypointPreview(), true);
  assert.equal(saved.sources.length, 0); assert.equal(saved.takes.length, 0);
`);
await run("saveProject()");
run(`
  assert.equal(isWaypointPreview(), false);
  assert.equal(saved.sources.length, 0); assert.equal(saved.takes.length, 0);
  assert.equal(saved.shot.points.length, 3);
`);
run(`
  function stripClick(i, shiftKey = false, del = false) {
    $("shotStrip").listeners.click({ target: { dataset: { [del ? "del" : "go"]: String(i) } }, shiftKey });
  }
  function press(code, options = {}) {
    const event = { code, target: { tagName: "DIV" }, preventDefault() { this.prevented = true; }, ...options };
    listeners.keydown.forEach(handler => handler(event));
    return event;
  }

  reset();
  const initial = structuredClone(shot.points), initialSnapshot = JSON.stringify(snapshot());
  cine.mode = "orbit";
  stripClick(1, true);
  assert.equal(repositionWaypoint, shot.points[1]);
  assert.deepEqual(cam.pos.toArray(), initial[1].pos);
  assert.equal(cam.yaw, initial[1].yaw); assert.equal(cam.pitch, initial[1].pitch);
  assert.equal(cine.mode, "free");
  assert.equal($("repositionBadge").hidden, false);
  assert.equal($("repositionHint").textContent, "Waypoint 2 · K to replace · Esc to cancel");
  assert.equal($("shotAdd").textContent, "Replace waypoint");
  assert.equal($("shotStrip").chips[1].classList.contains("reposition"), true);
  assert.equal(JSON.stringify(snapshot()), initialSnapshot);
  assert.equal(dirty, false); assert.equal(undoStack.length, 0);

  cam.pos.fromArray([2.123456, 3.234567, 4.345678]); cam.yaw = 0.345678; cam.pitch = -0.123456;
  const replacement = { pos: [2.1235, 3.2346, 4.3457], yaw: 0.3457, pitch: -0.1235 };
  press("KeyK");
  assert.equal(repositionWaypoint, null); assert.equal($("repositionBadge").hidden, true);
  assert.equal($("shotAdd").textContent, "+ Waypoint");
  assert.equal(shot.points.length, 3); assert.deepEqual(shot.points[1], replacement);
  assert.deepEqual(shot.points[0], initial[0]); assert.deepEqual(shot.points[2], initial[2]);
  assert.equal(dirty, true); assert.equal(undoStack.length, 1);
  press("KeyK", { repeat: true }); assert.equal(shot.points.length, 3);
  undo(); assert.deepEqual(shot.points, initial); assert.equal(repositionWaypoint, null);
  redo(); assert.deepEqual(shot.points[1], replacement); assert.equal(repositionWaypoint, null);
  press("KeyK"); assert.equal(shot.points.length, 4);

  reset(); stripClick(0, true); stripClick(2, true);
  assert.equal(repositionWaypoint, shot.points[2]);
  assert.equal($("shotStrip").chips[0].classList.contains("reposition"), false);
  assert.equal($("shotStrip").chips[2].classList.contains("reposition"), true);
  cam.pos.fromArray([8, 9, 10]);
  assert.equal(press("Escape", { target: { tagName: "INPUT" } }).prevented, true);
  assert.equal(repositionWaypoint, null); assert.deepEqual(cam.pos.toArray(), [8, 9, 10]);
  assert.deepEqual(shot.points, initial); assert.equal(undoStack.length, 0); assert.equal(dirty, false);
  stripClick(0, true); stripClick(1);
  assert.equal(repositionWaypoint, null); assert.deepEqual(cam.pos.toArray(), initial[1].pos);
  stripClick(0, true); cam.pos.fromArray([7, 8, 9]); $("shotAdd").click();
  assert.equal(repositionWaypoint, null); assert.deepEqual(shot.points[0].pos, [7, 8, 9]);
  assert.equal(shot.points.length, 3);

  reset(); stripClick(1, true);
  press("KeyK", { target: { tagName: "TEXTAREA" } });
  assert.equal(repositionWaypoint, shot.points[1]); assert.deepEqual(shot.points, initial);
  // Defensive handling: a stale reference must never turn K into an append.
  shot.points.splice(1, 1); press("KeyK");
  assert.equal(repositionWaypoint, null); assert.equal(shot.points.length, 2);

  for (const leave of [
    () => stripClick(0, true, true), () => clearShot(), () => undo(), () => redo(),
    () => waypointsToTake(), () => previewWaypoints(), () => startRecording(),
    () => $("cineOrbit").onclick(), () => press("KeyO"),
  ]) {
    reset(); stripClick(1, true); leave();
    assert.equal(repositionWaypoint, null); assert.equal($("repositionBadge").hidden, true);
  }
  reset(); stripClick(0, true); startMotionRec("manual");
  assert.equal(repositionWaypoint, null); motionRec = null;
  reset(); previewWaypoints(); stripClick(1, true);
  assert.equal(takePreview, null); assert.equal(repositionWaypoint, shot.points[1]);
  cancelWaypointReposition();

  // Shift-click on take keys or edit blocks remains normal navigation.
  reset(); waypointsToTake(); stripClick(0, true); assert.equal(repositionWaypoint, null);
  const edit = newEdit("Reposition regression"); addBlock(edit, takes[0]);
  tlTarget = "edit:" + edit.id; updateTakeUi(); stripClick(0, true);
  assert.equal(repositionWaypoint, null);
  previewEdit(edit); shot.points = structuredClone(points); updateCineUi(); stripClick(0, true);
  assert.equal(takePreview, null); assert.equal(repositionWaypoint, shot.points[0]);

  reset(); stripClick(1, true);
`);
await run("saveProject(false)");
run(`
  assert.equal(repositionWaypoint, shot.points[1]);
  assert.equal($("repositionBadge").hidden, false);
  assert.deepEqual(saved.shot.points, points);
  assert.equal(Object.hasOwn(saved.shot, "repositionWaypoint"), false);
`);
run(`
  // Seven keys trigger the recorded-motion outlier filter. The deliberate
  // excursion in the middle must survive authoring, preview and serialization.
  const authored = Array.from({ length: 7 }, (_, i) => ({
    pos: [i, 1, [0, 0.1, -0.1, 5, 0.2, -0.2, 0.15][i]],
    yaw: i === 3 ? 2.5 : i * 0.1, pitch: i === 3 ? 0.5 : i * 0.02,
  }));
  function assertAuthoredKeys(clip, label) {
    const pr = procOf(clip), f = fxOf(clip);
    authored.forEach((expected, i) => {
      const t = invEase(pr.pts[i].t / pr.srcDur, f.ease) * pr.outDur;
      const actual = sampleTake(clip, t);
      const error = Math.hypot(...expected.pos.map((v, k) => v - actual.pos[k]));
      assert(error < 0.0001, label + ': waypoint ' + (i + 1) + ' moved by ' + error + ' m');
      const dy = actual.yaw - expected.yaw;
      assert(Math.abs(Math.atan2(Math.sin(dy), Math.cos(dy))) < 0.0001, label + ': yaw changed');
      assert(Math.abs(actual.pitch - expected.pitch) < 0.0001, label + ': pitch changed');
    });
    assert.equal(pr.spikes, 0, label + ': authored keys must not be despiked');
  }
  for (const loop of [false, true]) {
    reset(loop, authored); previewWaypoints();
    assertAuthoredKeys(takePreview.take, 'preview');
    assert.equal(sources.length, 0);
    const duration = previewDur();
    const previewPoses = Array.from({ length: 41 }, (_, i) => sampleTake(takePreview.take, i / 40 * duration));
    waypointsToTake();
    assert.equal(sources[0].kind, 'waypoints');
    assertAuthoredKeys(takes[0], 'saved take');
    previewPoses.forEach((p, i) => assert.deepEqual(sampleTake(takes[0], i / 40 * duration), p));
  }
`);
await run("saveProject()");
run(`
  assert.equal(saved.sources[0].kind, 'waypoints', 'export/save must retain source provenance');
  sources.length = 0; takes.length = 0;
`);
await run("loadProject('test')");
run(`
  assert.equal(sources[0].kind, 'waypoints', 'load must retain source provenance');
  assertAuthoredKeys(takes[0], 'reloaded take');
  const duplicate = { ...takes[0], id: uuid(), fx: { ...fxOf(takes[0]) } };
  delete duplicate._proc;
  assertAuthoredKeys(duplicate, 'duplicate');
  duplicate.fx = newFx(); fxTouched(duplicate);
  assertAuthoredKeys(duplicate, 'reset filters');

  // Untagged recordings, including older projects, still get spike repair.
  const src = sources[0]; delete src.kind;
  const legacy = { ...takes[0], id: uuid(), fx: { ...newFx(), trimAuto: false } };
  delete legacy._proc;
  assert(procOf(legacy).spikes > 0, 'legacy recording must still be despiked');
`);
console.log("PASSED: waypoint preview, repositioning, authored keys, persistence and saved-take parity");
