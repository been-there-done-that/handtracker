// Side-panel DOM for the Hand Lab: live pinch ratios, facing gauge, calibration,
// recorder controls, settings and an event log. Built once, then updated in place.

import { CONFIG } from "./config.js";
import { PINCH_FINGERS } from "./pinch.js";

const dom = {};
const settingControls = [];
let lastPanelT = 0;

function h(tag, props, children) {
  const n = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v);
    }
  }
  if (children) for (const c of children) if (c) n.append(c);
  return n;
}

function pad(n, w) {
  return String(n).padStart(w, "0");
}

function formatTime(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}.${pad(d.getMilliseconds(), 3)}`;
}

function setText(el, s) {
  if (el && el.textContent !== s) el.textContent = s;
}

function setWidth(el, frac) {
  const s = (Math.max(0, Math.min(1, frac)) * 100).toFixed(1) + "%";
  if (el.style.width !== s) el.style.width = s;
}

function kvRow(label) {
  const v = h("span", { class: "mono v" });
  return { el: h("div", { class: "kv" }, [h("span", { class: "k", text: label }), v]), v };
}

function meter() {
  const bar = h("div", { class: "bar" });
  return { el: h("div", { class: "meter" }, [bar]), bar };
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

function buildStatus() {
  const model = kvRow("Model");
  const delegate = kvRow("Delegate");
  const fps = kvRow("Render FPS");
  const infer = kvRow("Inference");
  const hands = kvRow("Hands");
  const cam = kvRow("Camera");
  dom.status = { model: model.v, delegate: delegate.v, fps: fps.v, infer: infer.v, hands: hands.v, cam: cam.v };
  return h("section", { class: "sec" }, [
    h("div", { class: "sec-title", text: "Status" }),
    model.el, delegate.el, fps.el, infer.el, hands.el, cam.el,
  ]);
}

function buildHandCard(key) {
  const r = {};
  r.root = h("section", { class: "sec card" });
  r.absent = h("span", { class: "absent-tag", text: "not detected" });
  r.head = h("div", { class: "card-head" }, [
    h("span", { class: "card-title", text: `${key} hand` }), r.absent,
  ]);

  const handedness = kvRow("Handedness");
  const facing = kvRow("Facing");
  const normal = kvRow("Normal z");
  const gesture = kvRow("ML gesture");
  const marks = kvRow("Landmarks");
  const scale = kvRow("Scale");

  r.facingBig = h("div", { class: "facing-big" }, [
    h("span", { class: "facing-emoji", text: "·" }),
    h("span", { class: "facing-name", text: "—" }),
    h("span", { class: "facing-angle mono", text: "" }),
  ]);

  r.pinches = {};
  const pinchRows = PINCH_FINGERS.map((f) => {
    const m = meter();
    const chip = h("span", { class: "chip off", text: "OFF" });
    const v = h("span", { class: "mono small v", text: "0.00" });
    r.pinches[f] = { meter: m.bar, chip, v, row: null };
    const row = h("div", { class: "prow" }, [
      h("span", { class: "fname", text: `thumb↔${f}` }), m.el, v, chip,
    ]);
    r.pinches[f].row = row;
    return row;
  });

  r.body = h("div", { class: "card-body" }, [
    r.facingBig,
    handedness.el, facing.el, normal.el, gesture.el, marks.el, scale.el,
    h("div", { class: "subtitle", text: "Pinch ratio (tip distance / palm width)" }),
    ...pinchRows,
  ]);
  r.root.append(r.head, r.body);
  return r;
}

function buildCalibration(actions) {
  const thresh = kvRow("Thresholds");
  const calibStatus = h("span", { class: "muted small" });
  const calibBtn = h("button", { class: "btn", text: "Calibrate pinch" });
  calibBtn.addEventListener("click", () => { actions.calibrate(); calibBtn.blur(); });

  const recBtn = h("button", { class: "btn", text: "Start recording" });
  recBtn.addEventListener("click", () => { actions.toggleRecord(); recBtn.blur(); });
  const exportBtn = h("button", { class: "btn", text: "Export JSON" });
  exportBtn.addEventListener("click", () => { actions.exportRecord(); exportBtn.blur(); });
  const frames = kvRow("Frames");
  const label = kvRow("Label (SPACE)");

  dom.calib = { thresh: thresh.v, status: calibStatus, btn: calibBtn };
  dom.rec = { btn: recBtn, frames: frames.v, label: label.v };

  return h("section", { class: "sec" }, [
    h("div", { class: "sec-title", text: "Calibration & recording" }),
    thresh.el,
    h("div", { class: "btnrow" }, [calibBtn]),
    calibStatus,
    h("div", { class: "subtitle", text: "Session recorder" }),
    h("div", { class: "btnrow" }, [recBtn, exportBtn]),
    frames.el, label.el,
    h("div", { class: "muted small", text: "Record, then hold SPACE whenever you intend to pinch. Export and tune thresholds from the data." }),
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

  const checkbox = (labelText, key, hint) => {
    const input = h("input", { type: "checkbox" });
    input.checked = !!settings[key];
    input.addEventListener("change", () => {
      settings[key] = input.checked;
      input.blur();
    });
    settingControls.push({ sync: () => { input.checked = !!settings[key]; } });
    rows.push(h("label", { class: "setting" }, [
      input, h("span", { text: labelText }), hint ? h("span", { class: "hint", text: hint }) : null,
    ]));
  };

  const slider = (labelText, key, [min, max], step) => {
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
      h("span", { text: labelText }), input, valueEl,
    ]));
  };

  checkbox("Smoothing", "smoothing", "S");
  slider("minCutoff", "minCutoff", CONFIG.smoothing.minCutoffRange, 0.05);
  slider("beta", "beta", CONFIG.smoothing.betaRange, 0.05);
  checkbox("Swap handedness", "swapHandedness");
  checkbox("Flip palm facing", "flipPalm");
  checkbox("Debug indices", "debug", "D");

  return h("section", { class: "sec" }, [
    h("div", { class: "sec-title", text: "Settings" }),
    ...rows,
    h("div", { class: "muted small", text: "Keys: C calibrate · R record · Space label · D debug · S smoothing · H hide panel" }),
  ]);
}

export function init(canvas, settings, actions) {
  dom.canvas = canvas;
  dom.overlay = document.getElementById("overlay");
  dom.overlayText = document.getElementById("overlay-text");
  dom.error = document.getElementById("error");
  dom.errorTitle = document.getElementById("error-title");
  dom.errorText = document.getElementById("error-text");
  dom.toast = document.getElementById("toast");
  dom.panel = document.getElementById("panel");

  dom.handCards = { Right: buildHandCard("Right"), Left: buildHandCard("Left") };

  dom.panel.replaceChildren(
    h("header", { class: "panel-head" }, [
      h("span", { class: "title", text: "Hand Lab" }),
      h("span", { class: "keys", text: "H" }),
    ]),
    buildStatus(),
    dom.handCards.Right.root,
    dom.handCards.Left.root,
    buildCalibration(actions),
    buildLog(),
    buildSettings(settings),
  );
  dom.toastTimer = null;
}

export function getContext() {
  return dom.canvas.getContext("2d");
}

export function togglePanel() {
  dom.panel.classList.toggle("hidden");
}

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

export function showToast(text) {
  setText(dom.toast, text);
  dom.toast.classList.remove("show");
  void dom.toast.offsetWidth;
  dom.toast.classList.add("show");
  clearTimeout(dom.toastTimer);
  dom.toastTimer = setTimeout(() => dom.toast.classList.remove("show"), 1200);
}

export function logEvent(text, kind = "") {
  const node = h("li", { class: `log-entry flash ${kind}` }, [
    h("span", { class: "mono muted", text: formatTime(Date.now()) }),
    h("span", { class: "log-type", text }),
  ]);
  dom.logList.prepend(node);
  while (dom.logList.children.length > 20) dom.logList.lastElementChild.remove();
}

// ---------------------------------------------------------------------------
// Per-frame update (throttled)
// ---------------------------------------------------------------------------

function updateHandCard(r, hand) {
  if (!hand) {
    r.root.classList.add("absent");
    r.absent.hidden = false;
    setText(r.facingBig.querySelector(".facing-name"), "—");
    setText(r.facingBig.querySelector(".facing-emoji"), "·");
    setText(r.facingBig.querySelector(".facing-angle"), "");
    return;
  }
  r.root.classList.remove("absent");
  r.absent.hidden = true;

  setText(r.facingBig.querySelector(".facing-emoji"),
    hand.facing.facing === "palm" ? "🖐" : hand.facing.facing === "back" ? "✋" : "◐");
  const nameEl = r.facingBig.querySelector(".facing-name");
  setText(nameEl, hand.facing.facing.toUpperCase());
  nameEl.className = `facing-name facing-${hand.facing.facing}`;
  setText(r.facingBig.querySelector(".facing-angle"), `${Math.round(hand.facing.angleDeg)}°`);

  // Handedness / facing / normal rows are the first kv rows inside the body.
  const kvs = r.body.querySelectorAll(".kv .v");
  setText(kvs[0], `${hand.key} ${(hand.score * 100).toFixed(0)}%`);
  setText(kvs[1], `${hand.facing.facing} ${Math.round(hand.facing.angleDeg)}°`);
  setText(kvs[2], hand.facing.z.toFixed(2));
  setText(kvs[3], hand.mlGesture ? `${hand.mlGesture.name} ${hand.mlGesture.score.toFixed(2)}` : "—");
  setText(kvs[4], hand.hasWorld ? "21 · world ✓" : "21 · world ✗");
  setText(kvs[5], `${Math.round(hand.scale.palmMm)}mm palm · ${Math.round(hand.scale.pinchMm)}mm pinch`);

  for (const f of PINCH_FINGERS) {
    const row = r.pinches[f];
    const p = hand.pinch[f];
    setWidth(row.meter, p.strength);
    setText(row.v, Number.isFinite(p.ratio) ? p.ratio.toFixed(2) : "∞");
    setText(row.chip, p.active ? "ON" : "OFF");
    row.chip.className = `chip ${p.active ? "on" : "off"}`;
    row.row.classList.toggle("on", p.active);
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
  setText(dom.status.cam, snap.camera || "—");

  updateHandCard(dom.handCards.Right, snap.hands.Right);
  updateHandCard(dom.handCards.Left, snap.hands.Left);

  setText(dom.calib.thresh, `on ${snap.pinchCfg.onRatio.toFixed(2)} · off ${snap.pinchCfg.offRatio.toFixed(2)}`);
  if (snap.calibration.active) {
    const left = Math.max(0, snap.calibration.remainingMs / 1000).toFixed(1);
    setText(dom.calib.status, `Hold a firm pinch… ${left}s (best ${Number.isFinite(snap.calibration.minRatio) ? snap.calibration.minRatio.toFixed(2) : "—"})`);
    dom.calib.btn.disabled = true;
  } else {
    setText(dom.calib.status, "Pinch firmly for 1.5s to set your own thresholds.");
    dom.calib.btn.disabled = false;
  }

  setText(dom.rec.btn, snap.recorder.recording ? "Stop recording" : "Start recording");
  setText(dom.rec.frames, snap.recorder.recording ? `${snap.recorder.frames} (live)` : String(snap.recorder.exportable));
  setText(dom.rec.label, snap.recorder.label ? "PINCH held" : "off");
  dom.rec.label.className = `mono v ${snap.recorder.label ? "label-on" : ""}`;
}
