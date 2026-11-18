// Temporal face events (spec section 6): blinks, winks, nod/shake, tilt, look-away, gaze,
// expression, mouth/brow edges, talking. Pure logic, no DOM, so it runs under node.
//
// Usage: call update(metrics, nowMs) once per new video frame. metrics is null when no face.
// Returns the events emitted by that call: { time, source, type, detail }.

import { FACE_CONFIG } from "./config.js";

// Number of direction reversals in vals whose swing is at least amp (zigzag count).
// Two reversals = up-down-up or down-up-down, i.e. two sign changes of the velocity.
export function countTurns(vals, amp) {
  if (vals.length < 2) return 0;
  let dir = 0;
  let ext = vals[0];
  let pivot = vals[0];
  let turns = 0;
  for (let i = 1; i < vals.length; i++) {
    const v = vals[i];
    if (dir === 0) {
      if (Math.abs(v - pivot) >= amp) {
        dir = v > pivot ? 1 : -1;
        ext = v;
      }
    } else if (dir === 1) {
      if (v > ext) ext = v;
      else if (ext - v >= amp) {
        turns++;
        dir = -1;
        pivot = ext;
        ext = v;
      }
    } else {
      if (v < ext) ext = v;
      else if (v - ext >= amp) {
        turns++;
        dir = 1;
        pivot = ext;
        ext = v;
      }
    }
  }
  return turns;
}

function range(vals) {
  let lo = Infinity, hi = -Infinity;
  for (const v of vals) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return vals.length ? hi - lo : 0;
}

// Metric used for each edge event.
const EDGE_VALUE = {
  SMILE: (m) => m.mouth.smile,
  MOUTH_OPEN: (m) => m.mouth.jawOpen,
  BROW_RAISE: (m) => m.brow.browRaise,
  FROWN: (m) => m.mouth.frown,
  KISS: (m) => m.mouth.pucker,
  PUFF: (m) => m.mouth.cheekPuff,
};

export class FaceEvents {
  constructor() {
    this.cool = new Map();          // key -> last fire time (ms)
    this.blinkTimes = [];           // times of BLINK events, for blinks/min
    this.blinkCount = 0;
    this.attention = true;          // false while looking away or no face
    this.lastWinkAt = -Infinity;    // ms time of the last WINK, used by WINK_PINCH
    this.reset();
  }

  // Clears per-face temporal state. Blink count and attention are kept.
  reset() {
    this.hist = [];
    this.closed = { L: false, R: false };
    this.bothStart = null;
    this.eyesClosedFired = false;
    this.wink = null;               // { side, start, otherMax }
    this.nodFired = false;
    this.tilt = { side: 0, start: null, fired: false };
    this.awaySince = null;
    this.okSince = null;
    this.isAway = false;
    this.gazeStable = null;
    this.gazeCand = null;
    this.gazeCandSince = 0;
    this.exprStable = null;
    this.exprSince = 0;
    this.exprCand = null;
    this.exprCandCount = 0;
    this.edges = {};
    for (const name of Object.keys(FACE_CONFIG.edges)) this.edges[name] = { active: false };
    this.jawAbove = null;
    this.crossings = [];
    this.lastCrossAt = -Infinity;
    this.talking = false;
  }

  // NOTE: blinks/min counts BLINK events in a rolling 60 s window; no scaling before a full minute.
  // Returns true and records the fire time if the cooldown has elapsed.
  ready(key, now, ms) {
    const last = this.cool.get(key);
    if (last !== undefined && now - last < ms) return false;
    this.cool.set(key, now);
    return true;
  }

  emit(out, source, type, detail) {
    out.push({ time: Date.now(), source, type, detail: detail || "" });
  }

  blinksPerMin(now) {
    this.blinkTimes = this.blinkTimes.filter((t) => now - t <= FACE_CONFIG.eyes.blinkWindowMs);
    return this.blinkTimes.length;
  }

  update(m, now) {
    const out = [];
    this.updateLookAway(m, now, out);
    if (m) {
      this.updateHistory(m, now);
      this.updateBlinks(m, now, out);
      this.updateWink(m, now, out);
      this.updateNodShake(now, out);
      this.updateTilt(m, now, out);
      this.updateGaze(m, now, out);
      this.updateExpression(m, now, out);
      this.updateEdges(m, now, out);
    } else {
      this.onFaceLost();
    }
    this.updateTalking(m, now, out);
    return out;
  }

  // Face lost: nothing per-face can continue, so drop the transient state.
  onFaceLost() {
    this.hist = [];
    this.closed = { L: false, R: false };
    this.bothStart = null;
    this.eyesClosedFired = false;
    this.wink = null;
    this.tilt = { side: 0, start: null, fired: false };
    this.jawAbove = null;
    this.gazeCand = null;
    this.exprCand = null;
    this.exprCandCount = 0;
  }

  // LOOK_AWAY / LOOK_BACK. Face lost counts as away after its own (shorter) limit.
  updateLookAway(m, now, out) {
    const H = FACE_CONFIG.head;
    let away = true;
    let limit = H.faceLostAwayMs;
    let detail = "no face";
    if (m) {
      const p = m.pose;
      const bad = Math.abs(p.yaw) > H.lookAwayYawDeg || Math.abs(p.pitch) > H.lookAwayPitchDeg;
      away = bad;
      limit = H.lookAwayMs;
      detail = `yaw ${p.yaw.toFixed(0)}° pitch ${p.pitch.toFixed(0)}°`;
    }

    if (away) {
      this.okSince = null;
      if (this.awaySince === null) this.awaySince = now;
      if (!this.isAway && now - this.awaySince >= limit) {
        this.isAway = true;
        this.attention = false;
        this.emit(out, "Face", "LOOK_AWAY", detail);
      }
    } else {
      this.awaySince = null;
      if (this.isAway) {
        if (this.okSince === null) this.okSince = now;
        if (now - this.okSince >= H.lookBackMs) {
          this.isAway = false;
          this.attention = true;
          this.okSince = null;
          this.emit(out, "Face", "LOOK_BACK", "");
        }
      }
    }
  }

  updateHistory(m, now) {
    this.hist.push({
      t: now,
      yaw: m.pose.yaw,
      pitch: m.pose.pitch,
      roll: m.pose.roll,
      blinkL: m.eyes.L.blink,
      blinkR: m.eyes.R.blink,
      jawOpen: m.mouth.jawOpen,
      gx: m.gaze.gx,
      gy: m.gaze.gy,
    });
    while (this.hist.length && now - this.hist[0].t > FACE_CONFIG.historyMs) this.hist.shift();
  }

  // BLINK, LONG_BLINK, EYES_CLOSED, EYES_OPEN. Closed flags use hysteresis.
  updateBlinks(m, now, out) {
    const E = FACE_CONFIG.eyes;
    const prevL = this.closed.L, prevR = this.closed.R;
    const bL = m.eyes.L.blink, bR = m.eyes.R.blink;
    this.closed.L = prevL ? bL > E.openBelow : bL > E.closeOn;
    this.closed.R = prevR ? bR > E.openBelow : bR > E.closeOn;

    const bothNow = this.closed.L && this.closed.R;
    const bothBefore = prevL && prevR;
    if (bothNow && !bothBefore) this.bothStart = now;

    if (bothBefore && !bothNow) {
      const dur = now - this.bothStart;
      if (dur <= E.blinkMaxMs) {
        this.blinkCount++;
        this.blinkTimes.push(now);
        this.emit(out, "Face", "BLINK", "");
      } else if (dur <= E.longBlinkMaxMs) {
        this.emit(out, "Face", "LONG_BLINK", "");
      }
      if (this.eyesClosedFired) {
        this.eyesClosedFired = false;
        this.emit(out, "Face", "EYES_OPEN", "");
      }
    }

    if (bothNow && !this.eyesClosedFired && now - this.bothStart >= E.eyesClosedMs) {
      this.eyesClosedFired = true;
      this.emit(out, "Face", "EYES_CLOSED", "");
    }
  }

  // WINK_LEFT / WINK_RIGHT: one eye closed for 120..1200 ms while the other stayed open throughout.
  // Source is "Left" or "Right" (the user's eye).
  updateWink(m, now, out) {
    const E = FACE_CONFIG.eyes;
    const cl = this.closed;
    const exactlyOne = cl.L !== cl.R;
    const sideNow = cl.L ? "L" : "R";

    const w = this.wink;
    if (w) {
      const other = w.side === "L" ? m.eyes.R.blink : m.eyes.L.blink;
      if (other > w.otherMax) w.otherMax = other;
      const sideStillClosed = w.side === "L" ? cl.L : cl.R;
      if (!exactlyOne || sideNow !== w.side) {
        this.wink = null;
        const dur = now - w.start;
        const valid = w.otherMax < E.winkOtherMax && !sideStillClosed &&
                      dur >= E.winkMinMs && dur <= E.winkMaxMs;
        // NOTE: WINK events use source "Left" / "Right" (the eye that winked), not "Face".
        const name = w.side === "L" ? "Left" : "Right";
        if (valid && this.ready(`wink${w.side}`, now, E.winkCooldownMs)) {
          this.emit(out, name, `WINK_${name.toUpperCase()}`, "");
          this.lastWinkAt = now;
        }
      }
    }
    if (!this.wink && exactlyOne) {
      const other = sideNow === "L" ? m.eyes.R.blink : m.eyes.L.blink;
      this.wink = { side: sideNow, start: now, otherMax: other };
    }
  }

  // NOD (pitch swings) and SHAKE (yaw swings). Uses the last 1.2 s of history.
  updateNodShake(now, out) {
    const pickWin = (cfg) => this.hist.filter((e) => now - e.t <= cfg.windowMs);
    const nodWin = pickWin(FACE_CONFIG.nod);
    if (nodWin.length >= 3) {
      const pitch = nodWin.map((e) => e.pitch);
      const yaw = nodWin.map((e) => e.yaw);
      const N = FACE_CONFIG.nod;
      if (countTurns(pitch, N.minSwingDeg) >= N.minTurns &&
          range(yaw) < N.ratio * range(pitch) &&
          this.ready("NOD", now, N.cooldownMs)) {
        this.emit(out, "Face", "NOD", "yes");
      }
    }
    const shakeWin = pickWin(FACE_CONFIG.shake);
    if (shakeWin.length >= 3) {
      const pitch = shakeWin.map((e) => e.pitch);
      const yaw = shakeWin.map((e) => e.yaw);
      const S = FACE_CONFIG.shake;
      if (countTurns(yaw, S.minSwingDeg) >= S.minTurns &&
          range(pitch) < S.ratio * range(yaw) &&
          this.ready("SHAKE", now, S.cooldownMs)) {
        this.emit(out, "Face", "SHAKE", "no");
      }
    }
  }

  // TILT_LEFT / TILT_RIGHT: |roll| > 15 for 300 ms, once; re-armed below 8.
  // NOTE: roll > 0 (clockwise on screen) is reported as TILT_RIGHT. Verify with the head axes.
  updateTilt(m, now, out) {
    const T = FACE_CONFIG.tilt;
    const roll = m.pose.roll;
    const a = Math.abs(roll);
    if (a < T.rearmDeg) this.tilt.fired = false;
    if (a > T.onDeg) {
      const side = roll > 0 ? 1 : -1;
      if (this.tilt.start === null || side !== this.tilt.side) {
        this.tilt.start = now;
        this.tilt.side = side;
      }
      if (!this.tilt.fired && now - this.tilt.start >= T.holdMs) {
        this.tilt.fired = true;
        this.emit(out, "Face", side > 0 ? "TILT_RIGHT" : "TILT_LEFT", `${roll.toFixed(0)}°`);
      }
    } else {
      this.tilt.start = null;
    }
  }

  // GAZE: a new direction label that holds for 250 ms.
  updateGaze(m, now, out) {
    const G = FACE_CONFIG.gaze;
    const label = m.gaze.label;
    if (this.gazeStable === null) {
      this.gazeStable = label;
      this.gazeCand = label;
      this.gazeCandSince = now;
      return;
    }
    if (label !== this.gazeCand) {
      this.gazeCand = label;
      this.gazeCandSince = now;
    } else if (label !== this.gazeStable && now - this.gazeCandSince >= G.stableMs) {
      this.gazeStable = label;
      if (this.ready("GAZE", now, G.cooldownMs)) this.emit(out, "Face", "GAZE", label);
    }
  }

  // EXPRESSION: the raw expression must repeat for debounceFrames frames before it becomes stable.
  updateExpression(m, now, out) {
    const raw = m.expression;
    if (raw !== this.exprCand) {
      this.exprCand = raw;
      this.exprCandCount = 1;
    } else {
      this.exprCandCount++;
    }
    if (this.exprCandCount >= FACE_CONFIG.expression.debounceFrames && raw !== this.exprStable) {
      const prev = this.exprStable;
      this.exprStable = raw;
      this.exprSince = now;
      if (prev !== null) this.emit(out, "Face", "EXPRESSION", `${prev} → ${raw}`);
    }
  }

  // SMILE, MOUTH_OPEN, BROW_RAISE, FROWN, KISS, PUFF: rising edge with hysteresis and cooldown.
  updateEdges(m, now, out) {
    for (const name of Object.keys(FACE_CONFIG.edges)) {
      const cfg = FACE_CONFIG.edges[name];
      const v = EDGE_VALUE[name](m);
      const st = this.edges[name];
      if (!st.active && v > cfg.on) {
        st.active = true;
        if (this.ready(`edge:${name}`, now, cfg.cooldownMs)) this.emit(out, "Face", name, "");
      } else if (st.active && v < cfg.off) {
        st.active = false;
      }
    }
  }

  // TALKING_START / TALKING_STOP: jawOpen crosses the level >= 4 times in 1.5 s; no crossing for 1 s stops.
  updateTalking(m, now, out) {
    const T = FACE_CONFIG.talking;
    if (m) {
      const above = m.mouth.jawOpen > T.jawLevel;
      if (this.jawAbove !== null && above !== this.jawAbove) {
        this.crossings.push(now);
        this.lastCrossAt = now;
      }
      this.jawAbove = above;
    }
    while (this.crossings.length && now - this.crossings[0] > T.windowMs) this.crossings.shift();

    if (!this.talking && this.crossings.length >= T.minCrossings) {
      this.talking = true;
      this.emit(out, "Face", "TALKING_START", "");
    } else if (this.talking && now - this.lastCrossAt >= T.stopMs) {
      this.talking = false;
      this.crossings = [];
      this.emit(out, "Face", "TALKING_STOP", "");
    }
  }
}
