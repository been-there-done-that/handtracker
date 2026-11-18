// Face + hand combo gestures (spec section 8) and the attention gate for the log.
// Points are converted to pixel space (unmirrored), as the spec asks for distance checks.

import { FACE_CONFIG } from "./config.js";

export const COMBO_EMOJI = {
  SHHH: "🤫",
  THINKING: "🤔",
  FACEPALM: "🤦",
  APPROVED: "😁👍",
  WINK_PINCH: "😉🤏",
};

const THINKING_POSES = new Set(["FIST", "POINT", "L_SHAPE"]);
const PALM_INDICES = [0, 5, 9, 13, 17];

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function mid(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export class Combos {
  constructor() {
    this.cool = new Map();          // combo name -> last fire time (ms)
    this.holds = new Map();         // key -> { since, fired }
    this.lastBox = null;            // { box, t } last face bounding box, pixel space
    this.lastWinkAt = -Infinity;
    this.lastIgnoredAt = -Infinity;
  }

  ready(key, now, ms) {
    const last = this.cool.get(key);
    if (last !== undefined && now - last < ms) return false;
    this.cool.set(key, now);
    return true;
  }

  // True once when cond has held for ms. Re-arms when cond becomes false.
  held(key, cond, now, ms) {
    if (!cond) {
      this.holds.delete(key);
      return false;
    }
    let h = this.holds.get(key);
    if (!h) {
      h = { since: now, fired: false };
      this.holds.set(key, h);
    }
    if (!h.fired && now - h.since >= ms) {
      h.fired = true;
      return true;
    }
    return false;
  }

  combo(out, type, label) {
    out.push({ time: Date.now(), source: "Combo", type, detail: `${COMBO_EMOJI[type]} ${label}` });
  }

  // ctx: {
  //   now (ms), vw, vh,
  //   face: smoothed normalized landmarks or null,
  //   faceBox: pixel box {x0, y0, x1, y1} of the current face or null,
  //   expression: stable expression name,
  //   hands: { Left, Right } analyzed hands or null entries,
  //   handEvents: hand events emitted this frame,
  //   faceEvents: face events emitted this frame,
  // }
  // Returns the combo events emitted this frame.
  update(ctx) {
    const { now, vw, vh, face, hands } = ctx;
    const C = FACE_CONFIG.combos;
    const out = [];
    const P = (p) => ({ x: p.x * vw, y: p.y * vh });
    const fx = face ? (i) => P(face[i]) : null;

    if (ctx.faceBox) this.lastBox = { box: ctx.faceBox, t: now };
    const box = this.lastBox && now - this.lastBox.t <= C.facepalmBoxMaxAgeMs ? this.lastBox.box : null;

    for (const key of ["Left", "Right"]) {
      const h = hands[key];
      const tip = h ? P(h.lm[8]) : null;
      const palmN = h ? {
        x: PALM_INDICES.reduce((s, i) => s + h.lm[i].x, 0) / PALM_INDICES.length,
        y: PALM_INDICES.reduce((s, i) => s + h.lm[i].y, 0) / PALM_INDICES.length,
      } : null;
      const palm = palmN ? P(palmN) : null;

      // SHHH: POINT with the index tip close to the mouth.
      let shhh = false;
      if (h && fx && h.stablePose === "POINT") {
        const mouthC = mid(fx(13), fx(14));
        const mouthW = dist(fx(61), fx(291));
        shhh = dist(tip, mouthC) < C.shhhMouthRatio * mouthW;
      }
      if (this.held(`SHHH:${key}`, shhh, now, C.shhhMs) && this.ready("SHHH", now, C.shhhCooldownMs)) {
        this.combo(out, "SHHH", key);
      }

      // THINKING: hand at or below the chin, close to it.
      let thinking = false;
      if (h && fx && THINKING_POSES.has(h.stablePose)) {
        const chin = fx(152);
        const faceW = dist(fx(234), fx(454));
        const near = (p) => dist(p, chin) <= C.thinkingFaceRatio * faceW && p.y >= chin.y;
        thinking = near(palm) || near(tip);
      }
      if (this.held(`THINKING:${key}`, thinking, now, C.thinkingMs) && this.ready("THINKING", now, C.thinkingCooldownMs)) {
        this.combo(out, "THINKING", key);
      }

      // FACEPALM: open palm inside the (last known) face box.
      let facepalm = false;
      if (h && box && h.stablePose === "OPEN_PALM") {
        facepalm = palm.x >= box.x0 && palm.x <= box.x1 && palm.y >= box.y0 && palm.y <= box.y1;
      }
      if (this.held(`FACEPALM:${key}`, facepalm, now, C.facepalmMs) && this.ready("FACEPALM", now, C.facepalmCooldownMs)) {
        this.combo(out, "FACEPALM", key);
      }
    }

    // APPROVED: happy face and a thumbs up at the same time.
    const thumbs = (hands.Left && hands.Left.stablePose === "THUMBS_UP") ||
                   (hands.Right && hands.Right.stablePose === "THUMBS_UP");
    const approved = ctx.expression === "HAPPY" && !!thumbs;
    if (this.held("APPROVED", approved, now, C.approvedMs) && this.ready("APPROVED", now, C.approvedCooldownMs)) {
      this.combo(out, "APPROVED", "");
    }

    // WINK_PINCH: a PINCH_CLICK shortly after a wink.
    for (const ev of ctx.faceEvents) {
      if (ev.type === "WINK_LEFT" || ev.type === "WINK_RIGHT") this.lastWinkAt = now;
    }
    for (const ev of ctx.handEvents) {
      if (ev.type === "PINCH_CLICK" && now - this.lastWinkAt <= C.winkPinchWindowMs &&
          this.ready("WINK_PINCH", now, C.winkPinchCooldownMs)) {
        this.combo(out, "WINK_PINCH", ev.source);
      }
    }
    return out;
  }

  // NOTE: the gate covers combos too (they are hand-driven). The face mouse and calibration still get raw events.
  // Attention gate. When active (gate ON and not looking), hand and combo events are kept out
  // of the log and replaced by one muted line at most every 2 s.
  // Returns { shown: events to log, note: muted event or null }.
  gate(events, now, active) {
    if (!active) return { shown: events, note: null };
    let note = null;
    if (events.length && now - this.lastIgnoredAt >= FACE_CONFIG.combos.ignoredLogEveryMs) {
      this.lastIgnoredAt = now;
      note = { time: Date.now(), source: "Face", type: "ignored: not looking", detail: "", muted: true };
    }
    return { shown: [], note };
  }
}
