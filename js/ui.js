// Canvas drawing (video, skeleton, labels), side-panel DOM, event log and toast.
// The panel DOM is built once in init(); later updates only change text, widths and classes.

import { CONFIG } from "./config.js";
import { FINGERS, PINCH_FINGERS, TIP, POSE_EMOJI, mlAgreement } from "./gestures.js";

// ---------------------------------------------------------------------------
// Coordinate transform (section 3). This is the only landmark -> screen conversion.
// ---------------------------------------------------------------------------

const view = { vw: 1280, vh: 720, cw: 1, ch: 1, scale: 1, dw: 1, dh: 1, ox: 0, oy: 0 };

function recomputeView() {
  const scale = Math.max(view.cw / view.vw, view.ch / view.vh);
  view.scale = scale;
  view.dw = view.vw * scale;
  view.dh = view.vh * scale;
  view.ox = (view.cw - view.dw) / 2;
  view.oy = (view.ch - view.dh) / 2;
}

// Call once per frame with the current video size.
export function updateView(vw, vh) {
  if (vw > 0 && vh > 0) {
    view.vw = vw;
    view.vh = vh;
  }
  recomputeView();
}

// x, y: normalized image coords (unmirrored, 0..1). Returns canvas CSS pixels.
export function toScreen(x, y) {
  return { x: view.ox + (1 - x) * view.dw, y: view.oy + y * view.dh };   // (1 - x) = mirror
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

export function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function setText(el, s) {
  if (el.textContent !== s) el.textContent = s;
}

function setWidth(el, frac) {
  const pct = clamp(frac, 0, 1) * 100;
  const s = pct.toFixed(1) + "%";
  if (el.style.width !== s) el.style.width = s;
}

function h(tag, props, children) {
  const n = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v);
    }
  }
  if (children) for (const c of children) n.append(c);
  return n;
}

function pad(n, w) {
  return String(n).padStart(w, "0");
}

function formatTime(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}.${pad(d.getMilliseconds(), 3)}`;
}

// ---------------------------------------------------------------------------
// DOM refs and build
// ---------------------------------------------------------------------------

const dom = {};
const settingControls = [];   // { key, sync() }
let ctx = null;
let lastPanelT = 0;

const FINGER_COLORS = {
  thumb: "#ff6b6b",
  index: "#ffd93d",
  middle: "#6bcb77",
  ring: "#4d96ff",
  pinky: "#c77dff",
};

const BONES = {
  thumb: [[0, 1], [1, 2], [2, 3], [3, 4]],
  index: [[0, 5], [5, 6], [6, 7], [7, 8]],
  middle: [[0, 9], [9, 10], [10, 11], [11, 12]],
  ring: [[0, 13], [13, 14], [14, 15], [15, 16]],
  pinky: [[0, 17], [17, 18], [18, 19], [19, 20]],
};
const PALM_BONES = [[5, 9], [9, 13], [13, 17]];

const CURSOR_COLOR = { Right: "#22d3ee", Left: "#e879f9" };

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const cw = window.innerWidth;
  const ch = window.innerHeight;
  dom.canvas.width = Math.round(cw * dpr);
  dom.canvas.height = Math.round(ch * dpr);
  dom.canvas.style.width = cw + "px";
  dom.canvas.style.height = ch + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  view.cw = cw;
  view.ch = ch;
  recomputeView();
}

function kvRow(label) {
  const v = h("span", { class: "mono v" }, []);
  return { el: h("div", { class: "kv" }, [h("span", { class: "k", text: label }), v]), v };
}

function meter() {
  const bar = h("div", { class: "bar" });
  return { el: h("div", { class: "meter" }, [bar]), bar };
}

function buildStatus() {
  const model = kvRow("Model");
  const delegate = kvRow("Delegate");
  const fps = kvRow("Render FPS");
  const infer = kvRow("Inference");
  const hands = kvRow("Hands");
  dom.status = { model: model.v, delegate: delegate.v, fps: fps.v, infer: infer.v, hands: hands.v };
  return h("section", { class: "sec" }, [
    h("div", { class: "sec-title", text: "Status" }),
    model.el, delegate.el, fps.el, infer.el, hands.el,
  ]);
}

function buildHandCard(key) {
  const r = {};
  r.root = h("section", { class: "sec card" });
  r.absent = h("span", { class: "absent-tag", text: "not detected" });
  r.head = h("div", { class: "card-head" }, [h("span", { class: "card-title", text: `${key} hand` }), r.absent]);
  r.emoji = h("span", { class: "pose-emoji", text: "·" });
  r.poseName = h("span", { class: "pose-name", text: "—" });
  r.stable = h("div", { class: "muted small" });
  r.big = h("div", { class: "pose-big" }, [r.emoji, r.poseName]);

  r.ml = h("span", { class: "mono v" });
  r.badge = h("span", { class: "badge na", text: "n/a" });
  r.mlRow = h("div", { class: "kv" }, [h("span", { class: "k", text: "ML label" }), h("span", { class: "mlwrap" }, [r.ml, r.badge])]);

  const conf = kvRow("Handedness");
  r.conf = conf.v;

  r.fingers = {};
  const fingerRows = FINGERS.map((f) => {
    const m = meter();
    const chip = h("span", { class: "chip", text: "curled" });
    r.fingers[f] = { meter: m.bar, chip };
    return h("div", { class: "frow" }, [
      h("span", { class: "fname", text: f }), m.el, chip,
    ]);
  });

  r.pinches = {};
  const pinchRows = PINCH_FINGERS.map((f) => {
    const m = meter();
    const v = h("span", { class: "mono small", text: "0.00" });
    r.pinches[f] = { meter: m.bar, row: null, v };
    const row = h("div", { class: "prow" }, [
      h("span", { class: "fname", text: `thumb↔${f}` }), m.el, v,
    ]);
    r.pinches[f].row = row;
    return row;
  });

  r.roll = kvRow("Roll");
  r.facing = kvRow("Palm / back");
  const pm = meter();
  r.proxBar = pm.bar;
  r.proxV = h("span", { class: "mono v" });
  r.proxRow = h("div", { class: "kv" }, [h("span", { class: "k", text: "Proximity" }), h("span", { class: "mlwrap" }, [pm.el, r.proxV])]);
  r.speed = kvRow("Speed");
  r.count = kvRow("Fingers up");

  r.body = h("div", { class: "card-body" }, [
    r.big, r.stable, r.mlRow, conf.el,
    h("div", { class: "subtitle", text: "Fingers" }), ...fingerRows,
    h("div", { class: "subtitle", text: "Pinches" }), ...pinchRows,
    r.roll.el, r.facing.el, r.proxRow, r.speed.el, r.count.el,
  ]);
  r.root.append(r.head, r.body);
  return r;
}

function buildTwoHands() {
  const dist = kvRow("Distance");
  const ang = kvRow("Angle");
  const both = kvRow("Both pinching");
  const zoom = kvRow("Zoom");
  const rot = kvRow("Rotate");
  dom.two = { dist: dist.v, ang: ang.v, both: both.v, zoom: zoom.v, rot: rot.v };
  dom.twoNeed = h("div", { class: "muted small", text: "need both hands" });
  dom.twoBody = h("div", { class: "card-body" }, [
    dist.el, ang.el, both.el, zoom.el, rot.el,
  ]);
  return h("section", { class: "sec" }, [
    h("div", { class: "sec-title", text: "Two hands" }),
    dom.twoNeed,
    dom.twoBody,
  ]);
}

function buildLog() {
  dom.logList = h("ol", { class: "log-list" });
  return h("section", { class: "sec" }, [
    h("div", { class: "sec-title", text: "Event log" }),
    dom.logList,
  ]);
}

function buildSettings(settings) {
  const rows = [];

  const checkbox = (label, key, hint) => {
    const input = h("input", { type: "checkbox" });
    input.checked = !!settings[key];
    input.addEventListener("change", () => {
      settings[key] = input.checked;
      input.blur();
    });
    settingControls.push({ sync: () => { input.checked = !!settings[key]; } });
    rows.push(h("label", { class: "setting" }, [
      input,
      h("span", { text: label }),
      hint ? h("span", { class: "hint", text: hint }) : null,
    ]));
  };

  const slider = (label, key, [min, max], step) => {
    const valueEl = h("span", { class: "mono small", text: String(settings[key]) });
    const input = h("input", { type: "range", min: String(min), max: String(max), step: String(step) });
    input.value = String(settings[key]);
    input.addEventListener("input", () => {
      settings[key] = parseFloat(input.value);
      setText(valueEl, settings[key].toFixed(2));
    });
    settingControls.push({
      sync: () => {
        input.value = String(settings[key]);
        setText(valueEl, Number(settings[key]).toFixed(2));
      },
    });
    rows.push(h("label", { class: "setting slider" }, [
      h("span", { text: label }), input, valueEl,
    ]));
  };

  checkbox("Smoothing", "smoothing", "S");
  slider("minCutoff", "minCutoff", CONFIG.smoothing.minCutoffRange, 0.05);
  slider("beta", "beta", CONFIG.smoothing.betaRange, 0.05);
  checkbox("Swap handedness", "swapHandedness");
  checkbox("Flip palm facing", "flipPalm");
  checkbox("Playground", "playground", "P");
  checkbox("Debug indices", "debug", "D");

  return h("section", { class: "sec" }, [
    h("div", { class: "sec-title", text: "Settings" }),
    ...rows,
    h("div", { class: "muted small", text: "Keys: P playground · D debug · S smoothing · H hide panel" }),
  ]);
}

// Builds the whole UI. settings: shared settings object (mutated by the controls).
export function init(canvasEl, settings) {
  dom.canvas = canvasEl;
  dom.overlay = document.getElementById("overlay");
  dom.overlayText = document.getElementById("overlay-text");
  dom.error = document.getElementById("error");
  dom.errorTitle = document.getElementById("error-title");
  dom.errorText = document.getElementById("error-text");
  dom.toast = document.getElementById("toast");
  dom.panel = document.getElementById("panel");

  ctx = canvasEl.getContext("2d");
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);

  dom.handCards = { Right: buildHandCard("Right"), Left: buildHandCard("Left") };
  dom.panel.replaceChildren(
    h("header", { class: "panel-head" }, [
      h("span", { class: "title", text: "Gesture Lab" }),
      h("span", { class: "keys", text: "H" }),
    ]),
    buildStatus(),
    dom.handCards.Right.root,
    dom.handCards.Left.root,
    buildTwoHands(),
    buildLog(),
    buildSettings(settings),
  );
  dom.toastTimer = null;
}

export function getContext() {
  return ctx;
}

export function togglePanel() {
  dom.panel.classList.toggle("hidden");
}

// Sync the checkboxes and sliders to the settings object (after a key press).
export function syncSettings() {
  for (const c of settingControls) c.sync();
}

export function setOverlay(text) {
  if (text) {
    setText(dom.overlayText, text);
    dom.overlay.hidden = false;
  } else {
    dom.overlay.hidden = true;
  }
}

export function showError(title, message) {
  setText(dom.errorTitle, title);
  setText(dom.errorText, message);
  dom.overlay.hidden = true;
  dom.error.hidden = false;
}

// ---------------------------------------------------------------------------
// Canvas drawing: steps 1-9 of section 7.
// ---------------------------------------------------------------------------

function drawSkeleton(c, hand) {
  const sp = hand.sp;
  c.lineWidth = 3;
  c.lineCap = "round";
  for (const f of FINGERS) {
    c.strokeStyle = FINGER_COLORS[f];
    c.beginPath();
    for (const [a, b] of BONES[f]) {
      c.moveTo(sp[a].x, sp[a].y);
      c.lineTo(sp[b].x, sp[b].y);
    }
    c.stroke();
  }
  c.strokeStyle = "rgba(255,255,255,0.5)";
  c.beginPath();
  for (const [a, b] of PALM_BONES) {
    c.moveTo(sp[a].x, sp[a].y);
    c.lineTo(sp[b].x, sp[b].y);
  }
  c.stroke();

  // Joints: small white dots.
  c.fillStyle = "#ffffff";
  for (let i = 0; i < 21; i++) {
    c.beginPath();
    c.arc(sp[i].x, sp[i].y, 2.5, 0, Math.PI * 2);
    c.fill();
  }

  // Fingertips: filled when extended, hollow ring when curled.
  for (const f of FINGERS) {
    const p = sp[TIP[f]];
    c.beginPath();
    if (hand.fingers[f] === "extended") {
      c.fillStyle = FINGER_COLORS[f];
      c.arc(p.x, p.y, 7, 0, Math.PI * 2);
      c.fill();
    } else {
      c.strokeStyle = FINGER_COLORS[f];
      c.lineWidth = 2;
      c.arc(p.x, p.y, 6, 0, Math.PI * 2);
      c.stroke();
    }
  }
}

function drawPinchGlows(c, hand) {
  for (const f of PINCH_FINGERS) {
    const p = hand.pinch[f];
    if (!p.active) continue;
    const pt = hand.pinchPoints[f];
    const r = 36 + (10 - 36) * p.strength;   // 36px when loose, 10px when strong
    const g = c.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r * 1.6);
    g.addColorStop(0, "rgba(34,211,238,0.9)");
    g.addColorStop(1, "rgba(34,211,238,0)");
    c.fillStyle = g;
    c.beginPath();
    c.arc(pt.x, pt.y, r * 1.6, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = "#ffffff";
    c.lineWidth = 2;
    c.beginPath();
    c.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    c.stroke();
  }
}

function drawLabel(c, hand) {
  const pose = hand.stablePose || hand.pose;
  const text = `${hand.key} · ${POSE_EMOJI[pose] || "·"} ${pose} · ${hand.fingerCount}`;
  c.font = "600 13px system-ui, sans-serif";
  const padX = 8, boxH = 24;
  const w = c.measureText(text).width + padX * 2;
  const bb = hand.bbox;
  let x = (bb.minX + bb.maxX) / 2 - w / 2;
  let y = bb.minY - boxH - 10;
  x = clamp(x, 4, view.cw - w - 4);
  y = Math.max(4, y);
  c.fillStyle = "rgba(10,12,20,0.65)";
  roundRectPath(c, x, y, w, boxH, 12);
  c.fill();
  c.fillStyle = "#ffffff";
  c.textBaseline = "middle";
  c.fillText(text, x + padX, y + boxH / 2);
}

function drawCursor(c, hand) {
  const p = hand.tip;
  c.beginPath();
  c.fillStyle = CURSOR_COLOR[hand.key] || "#ffffff";
  c.arc(p.x, p.y, 7, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = "#ffffff";
  c.lineWidth = 2;
  c.stroke();
}

function drawTwoHandLine(c, L, R, two) {
  c.save();
  c.setLineDash([8, 6]);
  c.strokeStyle = "rgba(255,255,255,0.7)";
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(L.palmScreen.x, L.palmScreen.y);
  c.lineTo(R.palmScreen.x, R.palmScreen.y);
  c.stroke();
  c.setLineDash([]);

  const mx = (L.palmScreen.x + R.palmScreen.x) / 2;
  const my = (L.palmScreen.y + R.palmScreen.y) / 2;
  let label = `d ${two.distance.toFixed(2)}`;
  if (two.pinching) {
    const rot = Math.round(two.rotate);
    label += `   zoom ×${two.zoom.toFixed(2)}  rot ${rot >= 0 ? "+" : ""}${rot}°`;
  }
  c.font = "600 13px ui-monospace, monospace";
  const w = c.measureText(label).width + 16;
  c.fillStyle = "rgba(10,12,20,0.65)";
  roundRectPath(c, mx - w / 2, my - 26, w, 22, 11);
  c.fill();
  c.fillStyle = "#ffffff";
  c.textBaseline = "middle";
  c.fillText(label, mx - w / 2 + 8, my - 15);
  c.restore();
}

function drawDebug(c, hand) {
  c.font = "11px ui-monospace, monospace";
  c.fillStyle = "#fde047";
  c.textBaseline = "alphabetic";
  for (let i = 0; i < 21; i++) {
    c.fillText(String(i), hand.sp[i].x + 5, hand.sp[i].y - 4);
  }
}

// hands: { Left, Right } (may be null). video: HTMLVideoElement. twoHand: events.two.
// afterSkeleton(ctx): called last, used for the playground (step 9).
export function drawFrame(video, hands, twoHand, opts) {
  const c = ctx;
  const cw = view.cw, ch = view.ch;

  // 1. Mirrored video, cover fit.
  c.fillStyle = "#000000";
  c.fillRect(0, 0, cw, ch);
  if (video && video.videoWidth > 0) {
    c.save();
    c.translate(view.ox + view.dw, view.oy);
    c.scale(-1, 1);
    c.drawImage(video, 0, 0, view.dw, view.dh);
    c.restore();
  }

  // 2. Light overlay.
  c.fillStyle = "rgba(0,0,0,0.15)";
  c.fillRect(0, 0, cw, ch);

  const present = ["Left", "Right"].map((k) => hands[k]).filter(Boolean);

  // 3. Skeletons.
  for (const hand of present) drawSkeleton(c, hand);

  // 4. Active pinch glows.
  for (const hand of present) drawPinchGlows(c, hand);

  // 5. Labels.
  for (const hand of present) drawLabel(c, hand);

  // 6. Cursor on index tip.
  for (const hand of present) drawCursor(c, hand);

  // 7. Two-hand line and readout.
  if (hands.Left && hands.Right && twoHand.present) {
    drawTwoHandLine(c, hands.Left, hands.Right, twoHand);
  }

  // 8. Debug indices.
  if (opts.debug) {
    for (const hand of present) drawDebug(c, hand);
  }

  // 9. Playground and anything else drawn last.
  if (opts.afterSkeleton) opts.afterSkeleton(c);
}

// ---------------------------------------------------------------------------
// Side panel updates (throttled to CONFIG.ui.panelHz).
// snap: { model, delegate, fps, inferenceMs, hands: {Left,Right}, twoHand }
// ---------------------------------------------------------------------------

function updateHandCard(r, hand) {
  if (!hand) {
    r.root.classList.add("absent");
    r.absent.hidden = false;
    setText(r.poseName, "—");
    setText(r.emoji, "·");
    setText(r.stable, "");
    return;
  }
  r.root.classList.remove("absent");
  r.absent.hidden = true;

  const pose = hand.stablePose || hand.pose;
  setText(r.emoji, POSE_EMOJI[pose] || "·");
  setText(r.poseName, pose);
  setText(r.stable, `stable for ${(hand.stableMs / 1000).toFixed(1)}s`);

  const agree = mlAgreement(pose, hand.mlGesture && hand.mlGesture.name);
  if (hand.mlGesture) {
    setText(r.ml, `${hand.mlGesture.name} ${hand.mlGesture.score.toFixed(2)}`);
  } else {
    setText(r.ml, "—");
  }
  if (agree === "agree") {
    setText(r.badge, "✓");
    r.badge.className = "badge ok";
  } else if (agree === "differ") {
    setText(r.badge, "≠");
    r.badge.className = "badge diff";
  } else {
    setText(r.badge, "n/a");
    r.badge.className = "badge na";
  }

  setText(r.conf, `${(hand.score * 100).toFixed(0)}%`);

  for (const f of FINGERS) {
    const row = r.fingers[f];
    setWidth(row.meter, hand.curl[f]);
    const state = hand.fingers[f];
    setText(row.chip, state);
    row.chip.className = state === "extended" ? "chip ext" : "chip curl";
  }

  for (const f of PINCH_FINGERS) {
    const p = hand.pinch[f];
    const row = r.pinches[f];
    setWidth(row.meter, p.strength);
    setText(row.v, p.strength.toFixed(2));
    row.row.classList.toggle("on", p.active);
  }

  setText(r.roll.v, `${hand.roll.toFixed(0)}°`);
  setText(r.facing.v, hand.facing);
  setWidth(r.proxBar, hand.proximityNorm);
  setText(r.proxV, hand.proximity.toFixed(3));
  setText(r.speed.v, `${hand.speed.toFixed(2)}/s`);
  setText(r.count.v, String(hand.fingerCount));
}

function updateTwoHands(two) {
  if (!two.present) {
    dom.twoNeed.hidden = false;
    dom.twoBody.hidden = true;
    return;
  }
  dom.twoNeed.hidden = true;
  dom.twoBody.hidden = false;
  setText(dom.two.dist, two.distance.toFixed(3));
  setText(dom.two.ang, `${two.angle.toFixed(0)}°`);
  setText(dom.two.both, two.bothPinching ? "yes" : "no");
  if (two.pinching) {
    setText(dom.two.zoom, `×${two.zoom.toFixed(2)}`);
    const rot = Math.round(two.rotate);
    setText(dom.two.rot, `${rot >= 0 ? "+" : ""}${rot}°`);
  } else {
    setText(dom.two.zoom, "—");
    setText(dom.two.rot, "—");
  }
}

export function updatePanel(snap, nowMs) {
  if (nowMs - lastPanelT < 1000 / CONFIG.ui.panelHz) return;
  lastPanelT = nowMs;

  const count = (snap.hands.Left ? 1 : 0) + (snap.hands.Right ? 1 : 0);
  setText(dom.status.model, snap.model);
  setText(dom.status.delegate, snap.delegate || "—");
  setText(dom.status.fps, snap.fps.toFixed(0));
  setText(dom.status.infer, `${snap.inferenceMs.toFixed(1)} ms`);
  setText(dom.status.hands, String(count));

  updateHandCard(dom.handCards.Right, snap.hands.Right);
  updateHandCard(dom.handCards.Left, snap.hands.Left);
  updateTwoHands(snap.twoHand);
}

// ---------------------------------------------------------------------------
// Event log and toast
// ---------------------------------------------------------------------------

export function addEvents(events) {
  for (const ev of events) {
    const detail = ev.detail ? ` ${ev.detail}` : "";
    const cls = ev.hand === "Both" ? "both" : ev.hand.toLowerCase();
    const node = h("li", { class: `log-entry flash ${cls}` }, [
      h("span", { class: "mono muted", text: formatTime(ev.time) }),
      h("span", { class: "log-hand", text: ev.hand }),
      h("span", { class: "log-type", text: ev.type + detail }),
    ]);
    dom.logList.prepend(node);
  }
  while (dom.logList.children.length > CONFIG.log.maxEntries) {
    dom.logList.lastElementChild.remove();
  }
}

export function showToast(ev) {
  const text = ev.type + (ev.detail ? ` ${ev.detail}` : "");
  setText(dom.toast, text);
  dom.toast.classList.remove("show");
  void dom.toast.offsetWidth;   // restart the CSS transition
  dom.toast.classList.add("show");
  clearTimeout(dom.toastTimer);
  dom.toastTimer = setTimeout(() => dom.toast.classList.remove("show"), CONFIG.log.toastMs);
}
