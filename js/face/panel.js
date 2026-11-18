// Side panel, event log, and toast (spec section 12). The DOM is built once; values update at <= 15 Hz.
// Reuses the hand lab's classes from styles.css; face-only classes live in face.css.

import { FACE_CONFIG } from "./config.js";
import { POSE_EMOJI, PINCH_FINGERS } from "../gestures.js";
import { EXPRESSION_EMOJI } from "./faceMetrics.js";

const SOURCE_CLASS = { Face: "face", Left: "left", Right: "right", Both: "both", Combo: "combo" };
const MOUTH_METERS = [
  ["jawOpen", "jawOpen"], ["smile", "smile"], ["frown", "frown"], ["pucker", "pucker"],
  ["funnel", "funnel"], ["cheekPuff", "cheekPuff"], ["browRaise", "browRaise"],
  ["browDown", "browDown"], ["sneer", "sneer"], ["lipPress", "lipPress"],
];
const SETTING_ROWS = [
  { key: "hands", label: "Hands", hint: "K" },
  { key: "mesh", label: "Mesh", hint: "M" },
  { key: "contours", label: "Contours" },
  { key: "irises", label: "Irises" },
  { key: "headAxes", label: "Head axes" },
  { key: "smoothing", label: "Smoothing", hint: "S" },
  // NOTE: verify the default by winking; see faceMetrics.js.
  { key: "swapBlend", label: "Swap face L/R blendshapes" },
  { key: "attentionGate", label: "Attention gate" },
  { key: "debug", label: "Debug", hint: "D" },
];

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const k of Object.keys(attrs || {})) {
    if (k === "class") node.className = attrs[k];
    else if (k === "text") node.textContent = attrs[k];
    else node.setAttribute(k, attrs[k]);
  }
  for (const c of children || []) node.append(c);
  return node;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function setWidth(bar, frac) {
  bar.style.width = `${clamp(frac, 0, 1) * 100}%`;
}

// Centered bar for a signed value in -45..45 degrees.
function setCenterBar(bar, deg) {
  const f = clamp(deg / 45, -1, 1);
  bar.style.left = `${f < 0 ? 50 + f * 50 : 50}%`;
  bar.style.width = `${Math.abs(f) * 50}%`;
}

function formatTime(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// A labelled meter row: returns { row, bar, num }.
function meterRow(label) {
  const bar = el("div", { class: "bar" });
  const num = el("span", { class: "v mono" }, []);
  const row = el("div", { class: "frow" }, [
    el("span", { class: "fname", text: label }),
    el("div", { class: "meter" }, [bar]),
    num,
  ]);
  return { row, bar, num };
}

// Row with a plain text value (no meter).
function textRow(label) {
  const val = el("span", { class: "v mono" }, []);
  const row = el("div", { class: "kv" }, [el("span", { class: "k", text: label }), val]);
  return { row, val };
}

export class Panel {
  // root: #panel element. toastEl: #toast element. actions: { set(key, value), button(name) }.
  constructor(root, toastEl, actions) {
    this.root = root;
    this.toastEl = toastEl;
    this.actions = actions;
    this.lastUpdate = 0;
    this.toastTimer = null;
    this.blendRows = new Map();    // name -> { row, bar, num }
    this.blendOrder = [];
    this.blendSortAt = 0;
    this.showAll = false;
    this.logList = null;
    this.refs = {};
    this.build();
  }

  isVisible() {
    return !this.root.classList.contains("hidden");
  }

  toggleVisible() {
    this.root.classList.toggle("hidden");
  }

  build() {
    const r = this.refs;
    const head = el("div", { class: "panel-head" }, [
      el("span", { class: "title", text: "Face Lab" }),
      el("span", { class: "keys", text: "K hands · M mesh · C calib · Z zero · 0/1/2 mode · H hide" }),
    ]);

    // 1. Status
    r.faceState = el("span", { class: "v mono" }, []);
    r.handState = el("span", { class: "v mono" }, []);
    r.fps = textRow("render fps");
    r.faces = textRow("faces detected");
    const status = el("div", { class: "sec" }, [
      el("div", { class: "sec-title", text: "Status" }),
      el("div", { class: "kv" }, [el("span", { class: "k", text: "face model" }), r.faceState]),
      el("div", { class: "kv" }, [el("span", { class: "k", text: "hand model" }), r.handState]),
      r.fps.row, r.faces.row,
    ]);

    // 2. Head
    r.yaw = this.centerRow("yaw");
    r.pitch = this.centerRow("pitch");
    r.roll = this.centerRow("roll");
    r.dist = textRow("distance");
    r.attention = textRow("attention");
    r.debugBox = el("div", { class: "muted small mono" }, []);
    const head2 = el("div", { class: "sec live" }, [
      el("div", { class: "sec-title", text: "Head" }),
      r.yaw.row, r.pitch.row, r.roll.row, r.dist.row, r.attention.row,
      r.debugBox,
    ]);

    // 3. Eyes
    r.openL = meterRow("left eye");
    r.openR = meterRow("right eye");
    r.earL = textRow("EAR left / right");
    r.squint = meterRow("squint");
    r.wide = meterRow("wide");
    r.blinks = textRow("blinks (total / per min)");
    r.gaze = textRow("gaze");
    r.gazeBox = el("div", { class: "gazebox" }, []);
    r.gazeDot = el("div", { class: "gazedot" }, []);
    r.gazeBox.append(r.gazeDot);
    r.calib = textRow("calibration");
    r.calibMsg = el("div", { class: "muted small" }, []);
    const calibBtn = el("button", { class: "btn", text: "Calibrate gaze (C)" }, []);
    calibBtn.addEventListener("click", () => this.actions.button("calibrate"));
    const clearBtn = el("button", { class: "btn", text: "Clear calibration" }, []);
    clearBtn.addEventListener("click", () => this.actions.button("clearCalib"));
    const eyes = el("div", { class: "sec live" }, [
      el("div", { class: "sec-title", text: "Eyes" }),
      r.openL.row, r.openR.row, r.earL.row, r.squint.row, r.wide.row,
      r.blinks.row, r.gaze.row, r.gazeBox,
      r.calib.row, r.calibMsg,
      el("div", { class: "btnrow" }, [calibBtn, clearBtn]),
    ]);

    // 4. Mouth and brows
    r.mouthMeters = {};
    const mouthRows = MOUTH_METERS.map(([key, label]) => {
      const m = meterRow(label);
      r.mouthMeters[key] = m;
      return m.row;
    });
    r.aspect = textRow("mouth aspect");
    r.talking = el("span", { class: "chip curl", text: "quiet" }, []);
    const mouth = el("div", { class: "sec live" }, [
      el("div", { class: "sec-title", text: "Mouth & brows" }),
      ...mouthRows,
      r.aspect.row,
      el("div", { class: "kv" }, [el("span", { class: "k", text: "talking" }), r.talking]),
    ]);

    // 5. Expression
    r.exprEmoji = el("span", { class: "expr-emoji", text: "😐" }, []);
    r.exprName = el("span", { class: "expr-name", text: "NEUTRAL" }, []);
    r.exprStable = el("div", { class: "muted small" }, []);
    const expr = el("div", { class: "sec live" }, [
      el("div", { class: "sec-title", text: "Expression" }),
      el("div", { class: "expr-big" }, [r.exprEmoji, r.exprName]),
      r.exprStable,
      el("div", { class: "muted small", text: "Expressions = muscle-movement heuristics, not emotion detection." }),
    ]);

    // 6. Hands
    r.handRows = {};
    const handBox = el("div", { class: "sec" }, [el("div", { class: "sec-title", text: "Hands" })]);
    for (const key of ["Left", "Right"]) {
      const val = el("span", { class: "mono", text: "" }, []);
      const chip = el("span", { class: "chip curl", text: "pinch" }, []);
      const row = el("div", { class: "hand-row" }, [
        el("span", { class: "fname", text: key }),
        val,
        chip,
      ]);
      r.handRows[key] = { row, val, chip };
      handBox.append(row);
    }

    // 7. All blendshapes
    r.blendList = el("div", { class: "blend-list" }, []);
    const showBtn = el("button", { class: "btn small-btn", text: "show all" }, []);
    showBtn.addEventListener("click", () => {
      this.showAll = !this.showAll;
      showBtn.textContent = this.showAll ? "show top 12" : "show all";
      this.applyBlendVisibility();
    });
    const blends = el("div", { class: "sec live" }, [
      el("div", { class: "sec-title", text: "Blendshapes" }),
      r.blendList,
      el("div", { class: "btnrow" }, [showBtn]),
    ]);

    // 8. Event log
    this.logList = el("ul", { class: "log-list" }, []);
    const log = el("div", { class: "sec" }, [
      el("div", { class: "sec-title", text: "Event log" }),
      this.logList,
    ]);

    // 9. Settings
    const settings = el("div", { class: "sec" }, [el("div", { class: "sec-title", text: "Settings" })]);
    r.checks = {};
    for (const row of SETTING_ROWS) {
      const input = el("input", { type: "checkbox" }, []);
      input.addEventListener("change", () => this.actions.set(row.key, input.checked));
      r.checks[row.key] = input;
      const kids = [input, el("span", { text: row.label })];
      if (row.hint) kids.push(el("span", { class: "hint", text: row.hint }));
      settings.append(el("label", { class: "setting" }, kids));
    }
    const select = el("select", { class: "select" }, [
      el("option", { value: "0", text: "Off" }, []),
      el("option", { value: "1", text: "Puppet" }, []),
      el("option", { value: "2", text: "Face mouse" }, []),
    ]);
    select.addEventListener("change", () => this.actions.set("playground", Number(select.value)));
    r.playSelect = select;
    settings.append(el("label", { class: "setting" }, [
      el("span", { text: "Playground" }),
      select,
      el("span", { class: "hint", text: "0/1/2" }),
    ]));
    const zeroBtn = el("button", { class: "btn", text: "Zero head pose (Z)" }, []);
    zeroBtn.addEventListener("click", () => this.actions.button("zero"));
    const hideBtn = el("button", { class: "btn", text: "Hide panel (H)" }, []);
    hideBtn.addEventListener("click", () => this.actions.button("hide"));
    settings.append(el("div", { class: "btnrow" }, [zeroBtn, hideBtn]));
    settings.append(el("div", { class: "muted small", text: "Webcam gaze is coarse: expect region-level accuracy." }));

    this.root.replaceChildren(head, status, head2, eyes, mouth, expr, handBox, blends, log, settings);
  }

  // Head row with a centered bar and a number.
  centerRow(label) {
    const bar = el("div", { class: "cbar" }, []);
    const num = el("span", { class: "v mono", text: "0°" }, []);
    const row = el("div", { class: "frow" }, [
      el("span", { class: "fname", text: label }),
      el("div", { class: "meter cmeter" }, [el("div", { class: "cmid" }), bar]),
      num,
    ]);
    return { row, bar, num };
  }

  // Keeps the blendshape list (sorted by score) in sync with the sort rate limit.
  updateBlendshapes(dsBs, now) {
    const names = Object.keys(dsBs);
    if (this.blendRows.size === 0) {
      for (const name of names) {
        const bar = el("div", { class: "bar" }, []);
        const num = el("span", { class: "v mono" }, []);
        const row = el("div", { class: "brow" }, [
          el("span", { class: "bname mono", text: name }),
          el("div", { class: "meter" }, [bar]),
          num,
        ]);
        this.blendRows.set(name, { row, bar, num });
        this.refs.blendList.append(row);
      }
    }
    if (now - this.blendSortAt >= 1000 / FACE_CONFIG.ui.blendSortHz || this.blendOrder.length === 0) {
      this.blendSortAt = now;
      this.blendOrder = names.slice().sort((a, b) => dsBs[b] - dsBs[a]);
      for (const name of this.blendOrder) this.refs.blendList.append(this.blendRows.get(name).row);
      this.applyBlendVisibility();
    }
    for (const name of names) {
      const r = this.blendRows.get(name);
      const v = dsBs[name];
      setWidth(r.bar, v);
      r.num.textContent = v.toFixed(2);
    }
  }

  applyBlendVisibility() {
    const top = FACE_CONFIG.ui.blendTop;
    this.blendOrder.forEach((name, i) => {
      this.blendRows.get(name).row.hidden = !this.showAll && i >= top;
    });
  }

  // Applies settings to the checkboxes and the playground select.
  syncSettings(settings) {
    for (const key of Object.keys(this.refs.checks)) this.refs.checks[key].checked = !!settings[key];
    this.refs.playSelect.value = String(settings.playground);
  }

  // snap: see main.js buildSnapshot(). Called every frame; updates only at panelHz.
  update(snap, now) {
    if (now - this.lastUpdate < 1000 / FACE_CONFIG.ui.panelHz) return;
    this.lastUpdate = now;
    const r = this.refs;

    this.root.classList.toggle("two-face", !!snap.twoFace);

    r.faceState.textContent = snap.face.text;
    r.handState.textContent = snap.hands.text;
    r.fps.val.textContent = snap.fps.toFixed(0);
    r.faces.val.textContent = snap.twoFace ? `${snap.faceCount} · 🕵️ mode` : String(snap.faceCount);

    const m = snap.m;
    if (m) {
      const d = m.ds;
      for (const [k, cb] of [["yaw", r.yaw], ["pitch", r.pitch], ["roll", r.roll]]) {
        setCenterBar(cb.bar, d[k]);
        cb.num.textContent = `${m.pose[k].toFixed(0)}°`;
      }
      r.dist.val.textContent = m.distanceCm === null ? "--" : `≈ ${m.distanceCm.toFixed(0)} cm`;
      r.attention.val.textContent = snap.attention ? "✓" : "🙈";

      setWidth(r.openL.bar, d.openL); r.openL.num.textContent = `${(d.openL * 100).toFixed(0)}%`;
      setWidth(r.openR.bar, d.openR); r.openR.num.textContent = `${(d.openR * 100).toFixed(0)}%`;
      r.earL.val.textContent = `${m.eyes.L.ear.toFixed(2)} / ${m.eyes.R.ear.toFixed(2)}`;
      setWidth(r.squint.bar, d.squint); r.squint.num.textContent = d.squint.toFixed(2);
      setWidth(r.wide.bar, d.wide); r.wide.num.textContent = d.wide.toFixed(2);

      r.gaze.val.textContent = m.gaze.label;
      r.gazeDot.style.left = `${(m.gaze.gx + 1) / 2 * 100}%`;
      r.gazeDot.style.top = `${(m.gaze.gy + 1) / 2 * 100}%`;

      for (const [key] of MOUTH_METERS) {
        const v = d[key];
        const mm = r.mouthMeters[key];
        setWidth(mm.bar, v);
        mm.num.textContent = v.toFixed(2);
      }
      r.aspect.val.textContent = m.mouth.aspect.toFixed(2);
      r.talking.textContent = snap.talking ? "talking" : "quiet";
      r.talking.className = `chip ${snap.talking ? "ext" : "curl"}`;

      this.updateBlendshapes(m.dsBs, now);
    } else {
      r.dist.val.textContent = "--";
      r.attention.val.textContent = snap.attention ? "✓" : "🙈";
      for (const cb of [r.yaw, r.pitch, r.roll]) {
        setCenterBar(cb.bar, 0);
        cb.num.textContent = "--";
      }
      for (const meter of [r.openL, r.openR, r.squint, r.wide]) {
        setWidth(meter.bar, 0);
        meter.num.textContent = "--";
      }
      r.earL.val.textContent = "--";
      r.gaze.val.textContent = "--";
      r.aspect.val.textContent = "--";
    }

    r.debugBox.hidden = !snap.settings.debug;
    if (snap.settings.debug && m) {
      const raw = m.rawPose;
      const mat = m.matrix ? Array.from(m.matrix).map((v) => v.toFixed(2)).join(" ") : "none";
      r.debugBox.textContent = `raw yaw ${raw.yaw.toFixed(1)} pitch ${raw.pitch.toFixed(1)} roll ${raw.roll.toFixed(1)}\nmatrix ${mat}`;
    }

    r.blinks.val.textContent = `${snap.blinkCount} / ${snap.blinksPerMin}`;

    const calibText = snap.calib.active
      ? `running ${Math.round(snap.calib.progress * 100)}%`
      : snap.calib.calibrated ? "calibrated ✓" : "not calibrated";
    r.calib.val.textContent = snap.calib.calibrated && snap.region ? `${calibText} · ${snap.region}` : calibText;
    r.calibMsg.textContent = snap.calib.message || "";

    r.exprEmoji.textContent = EXPRESSION_EMOJI[snap.expr.name] || "😐";
    r.exprName.textContent = snap.expr.name;
    r.exprStable.textContent = `stable for ${((now - snap.expr.since) / 1000).toFixed(1)}s`;

    for (const key of ["Left", "Right"]) {
      const h = snap.handsObj[key];
      const row = r.handRows[key];
      if (!snap.handsOn) {
        row.val.textContent = "off";
        row.chip.className = "chip curl";
        row.chip.textContent = "pinch";
        continue;
      }
      if (!h) {
        row.val.textContent = "absent";
        row.chip.className = "chip curl";
        row.chip.textContent = "pinch";
        continue;
      }
      const pose = h.stablePose || h.pose;
      row.val.textContent = `${POSE_EMOJI[pose] || "·"} ${pose} · ${h.fingerCount} up`;
      const pinching = PINCH_FINGERS.some((f) => h.pinch[f].active);
      row.chip.className = `chip ${pinching ? "ext" : "curl"}`;
      row.chip.textContent = pinching ? "pinch" : "pinch -";
    }
  }

  // Adds events to the top of the log, newest first.
  addEvents(events) {
    for (const ev of events) {
      const detail = ev.detail ? ` ${ev.detail}` : "";
      const cls = [`log-entry`, `flash`, SOURCE_CLASS[ev.source] || ""];
      if (ev.muted) cls.push("muted");
      const node = el("li", { class: cls.join(" ") }, [
        el("span", { class: "mono muted", text: formatTime(ev.time) }),
        el("span", { class: "log-hand", text: ev.source }),
        el("span", { class: "log-type", text: ev.type + detail }),
      ]);
      this.logList.prepend(node);
    }
    while (this.logList.children.length > FACE_CONFIG.ui.logMax) {
      this.logList.lastElementChild.remove();
    }
  }

  // Shows the newest event for toastMs. Combos get a bigger toast.
  showToast(ev) {
    const text = `${ev.type}${ev.detail ? ` ${ev.detail}` : ""}`;
    this.toastEl.textContent = text;
    this.toastEl.classList.toggle("combo", ev.source === "Combo");
    this.toastEl.classList.remove("show");
    void this.toastEl.offsetWidth;   // restart the CSS transition
    this.toastEl.classList.add("show");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove("show"), FACE_CONFIG.ui.toastMs);
  }
}
