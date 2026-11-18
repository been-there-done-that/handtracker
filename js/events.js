// Temporal logic: debounced poses, swipes, wave, pinch click/drag, hold, push,
// and two-hand state (pinch zoom/rotate, clap, frame).

import { CONFIG } from "./config.js";

const HANDS = ["Left", "Right"];

function newHandEvt() {
  return {
    hist: [],                 // {t, px, py, vx, vy, pose, pinch, prox}, last 1.5 s
    rawPose: null,
    rawCount: 0,
    stablePose: null,
    stableSince: 0,
    holdDone: false,
    pinchOn: false,
    pinchStartT: 0,
    pinchStartPalm: null,
    maxMove: 0,
    dragging: false,
  };
}

function newTwoHand() {
  return {
    present: false,
    distance: 0,
    angle: 0,
    bothPinching: false,
    pinching: false,
    startDistance: 1,
    startAngle: 0,
    zoom: 1,
    rotate: 0,
    hist: [],                 // {t, d} for clap detection
    frameArmed: true,
  };
}

// Wrap degrees to -180..180.
function wrap180(a) {
  return ((a + 180) % 360 + 360) % 360 - 180;
}

// Wave: x-velocity reversals with enough travel between them.
// Returns true when the window contains >= minReversals turns, each segment between turns >= minSegment.
function detectWave(win) {
  const dead = CONFIG.wave.velDeadzone;
  let dir = 0;
  let lastX = 0;
  const turns = [];
  for (const e of win) {
    if (Math.abs(e.vx) < dead) continue;
    const s = Math.sign(e.vx);
    if (dir !== 0 && s !== dir) turns.push(lastX);
    dir = s;
    lastX = e.px;
  }
  if (turns.length < CONFIG.wave.minReversals) return false;
  for (let i = 1; i < turns.length; i++) {
    if (Math.abs(turns[i] - turns[i - 1]) < CONFIG.wave.minSegment) return false;
  }
  return true;
}

export class EventEngine {
  constructor() {
    this.hands = { Left: newHandEvt(), Right: newHandEvt() };
    this.two = newTwoHand();
    this.cool = new Map();    // "Hand:TYPE" -> last fire time (ms)
  }

  // Returns true and records the fire time if the cooldown has elapsed.
  ready(key, now, ms) {
    const last = this.cool.get(key);
    if (last !== undefined && now - last < ms) return false;
    this.cool.set(key, now);
    return true;
  }

  emit(out, hand, type, detail) {
    out.push({ time: Date.now(), hand, type, detail: detail || "" });
  }

  // hands: { Left: hand|null, Right: hand|null } from gestures.analyzeHand
  // now: ms. aspect: video width / height.
  // Returns the list of events emitted this frame (oldest first).
  update(hands, now, aspect) {
    const out = [];
    for (const key of HANDS) {
      const h = hands[key];
      if (!h) {
        // Hand gone: drop its temporal state. Pose stays unset until it returns.
        this.hands[key] = newHandEvt();
        continue;
      }
      this.updateHand(key, h, now, out);
    }
    this.updateTwoHand(hands, now, aspect, out);
    return out;
  }

  updateHand(key, h, now, out) {
    const st = this.hands[key];

    // 1. Debounced stable pose.
    if (h.pose === st.rawPose) {
      st.rawCount++;
    } else {
      st.rawPose = h.pose;
      st.rawCount = 1;
    }
    if (st.rawCount >= CONFIG.pose.stableFrames && h.pose !== st.stablePose) {
      const prev = st.stablePose;
      st.stablePose = h.pose;
      st.stableSince = now;
      st.holdDone = false;
      // NOTE: the first stable pose after a hand appears is set silently (no POSE event from null).
      // NOTE: spec writes the log as "POSE  Right: FIST → OPEN_PALM"; we log hand "Right", type "POSE",
      // detail "FIST → OPEN_PALM" in the usual column layout.
      if (prev !== null) this.emit(out, key, "POSE", `${prev} → ${h.pose}`);
    }
    h.stablePose = st.stablePose !== null ? st.stablePose : h.pose;
    h.stableMs = st.stablePose !== null ? now - st.stableSince : 0;

    // 2. History.
    st.hist.push({
      t: now,
      px: h.palm.x,
      py: h.palm.y,
      vx: h.vel.x,
      vy: h.vel.y,
      pose: h.pose,
      pinch: h.pinch.index.active,
      prox: h.proximity,
    });
    while (st.hist.length && now - st.hist[0].t > CONFIG.history.ms) st.hist.shift();

    const pinching = h.pinch.index.active;

    // 3. Pinch lifecycle: PINCH_CLICK, DRAG_START, DRAG_END.
    // NOTE: pinch-based events use the index-tip pinch (4-8) only.
    if (pinching && !st.pinchOn) {
      st.pinchOn = true;
      st.pinchStartT = now;
      st.pinchStartPalm = { x: h.palm.x, y: h.palm.y };
      st.maxMove = 0;
      st.dragging = false;
    } else if (pinching && st.pinchOn) {
      const mv = Math.hypot(h.palm.x - st.pinchStartPalm.x, h.palm.y - st.pinchStartPalm.y);
      if (mv > st.maxMove) st.maxMove = mv;
      if (!st.dragging && mv > CONFIG.drag.minMove) {
        st.dragging = true;
        this.emit(out, key, "DRAG_START", "");
      }
    } else if (!pinching && st.pinchOn) {
      st.pinchOn = false;
      if (st.dragging) {
        this.emit(out, key, "DRAG_END", "");
      } else if (now - st.pinchStartT <= CONFIG.pinchClick.maxMs &&
                 st.maxMove < CONFIG.pinchClick.maxMove) {
        this.emit(out, key, "PINCH_CLICK", "");
      }
    }

    // 4. Swipe: not pinching, displacement within the window.
    if (!pinching && st.hist.length >= 2) {
      const winStart = now - CONFIG.swipe.windowMs;
      const win = st.hist.filter((e) => e.t >= winStart);
      if (win.length >= 2) {
        const a = win[0];
        const b = win[win.length - 1];
        const dx = b.px - a.px;
        const dy = b.py - a.py;
        const ax = Math.abs(dx), ay = Math.abs(dy);
        const domX = ax >= ay;
        const dom = domX ? ax : ay;
        const other = domX ? ay : ax;
        let peak = 0;
        for (const e of win) {
          const s = Math.hypot(e.vx, e.vy);
          if (s > peak) peak = s;
        }
        if (dom > CONFIG.swipe.minDisp &&
            dom > CONFIG.swipe.dominance * other &&
            peak > CONFIG.swipe.minPeakSpeed &&
            this.ready(`${key}:SWIPE`, now, CONFIG.swipe.cooldownMs)) {
          let type;
          if (domX) type = dx > 0 ? "SWIPE_RIGHT" : "SWIPE_LEFT";
          else type = dy > 0 ? "SWIPE_DOWN" : "SWIPE_UP";
          this.emit(out, key, type, "");
        }
      }
    }

    // 5. Wave: stable OPEN_PALM with x-velocity reversals in the last 1.2 s.
    if (st.stablePose === "OPEN_PALM") {
      const winStart = now - CONFIG.wave.windowMs;
      const win = st.hist.filter((e) => e.t >= winStart);
      if (win.length >= 3 && detectWave(win) &&
          this.ready(`${key}:WAVE`, now, CONFIG.wave.cooldownMs)) {
        this.emit(out, key, "WAVE", "");
      }
    }

    // 6. Push (experimental): proximity rises > 18% within 300 ms.
    {
      const winStart = now - CONFIG.push.windowMs;
      let minProx = Infinity;
      for (const e of st.hist) {
        if (e.t >= winStart && e.t < now && e.prox < minProx) minProx = e.prox;
      }
      if (minProx > 0 && minProx < Infinity &&
          h.proximity > minProx * (1 + CONFIG.push.rise) &&
          this.ready(`${key}:PUSH`, now, CONFIG.push.cooldownMs)) {
        this.emit(out, key, "PUSH", "");
      }
    }

    // 7. Hold: stable pose (not NONE) unchanged for >= 1 s, emitted once per pose.
    if (st.stablePose && st.stablePose !== "NONE" && !st.holdDone &&
        now - st.stableSince >= CONFIG.hold.ms) {
      st.holdDone = true;
      this.emit(out, key, "HOLD", st.stablePose);
    }
  }

  updateTwoHand(hands, now, aspect, out) {
    const tw = this.two;
    const L = hands.Left, R = hands.Right;

    if (!L || !R) {
      if (tw.pinching) {
        tw.pinching = false;
        this.emit(out, "Both", "TWO_HAND_PINCH_END", "");
      }
      tw.present = false;
      tw.bothPinching = false;
      tw.zoom = 1;
      tw.rotate = 0;
      tw.hist.length = 0;
      tw.frameArmed = true;
      return;
    }

    tw.present = true;
    const dx = (R.palm.x - L.palm.x) * (aspect || 16 / 9);
    const dy = R.palm.y - L.palm.y;
    const distance = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;     // Left palm -> Right palm
    const bothPinching = L.pinch.index.active && R.pinch.index.active;
    tw.distance = distance;
    tw.angle = angle;
    tw.bothPinching = bothPinching;

    // Pinch start/end. Zoom and rotate are relative to the start.
    if (bothPinching && !tw.pinching) {
      tw.pinching = true;
      tw.startDistance = Math.max(distance, 1e-3);
      tw.startAngle = angle;
      this.emit(out, "Both", "TWO_HAND_PINCH_START", "");
    } else if (!bothPinching && tw.pinching) {
      tw.pinching = false;
      this.emit(out, "Both", "TWO_HAND_PINCH_END", "");
    }
    if (tw.pinching) {
      tw.zoom = distance / tw.startDistance;
      tw.rotate = wrap180(angle - tw.startAngle);
    } else {
      tw.zoom = 1;
      tw.rotate = 0;
    }

    // Clap: close together and closing fast.
    tw.hist.push({ t: now, d: distance });
    while (tw.hist.length && now - tw.hist[0].t > CONFIG.twoHand.historyMs) tw.hist.shift();
    if (distance < CONFIG.twoHand.clapDistance) {
      let ref = null;
      for (const e of tw.hist) {
        if (e.t <= now - CONFIG.twoHand.clapWindowMs) ref = e;
      }
      if (!ref && tw.hist.length) ref = tw.hist[0];
      if (ref && ref.t < now) {
        const shrink = (ref.d - distance) / ((now - ref.t) / 1000);
        if (shrink > CONFIG.twoHand.clapShrinkPerSec &&
            this.ready("Both:CLAP", now, CONFIG.twoHand.clapCooldownMs)) {
          this.emit(out, "Both", "CLAP", "");
        }
      }
    }

    // Frame: both stable poses are L_SHAPE. Re-arms when either pose changes.
    const bothL = L.stablePose === "L_SHAPE" && R.stablePose === "L_SHAPE";
    if (bothL && tw.frameArmed) {
      tw.frameArmed = false;
      this.emit(out, "Both", "FRAME", "");
    } else if (!bothL) {
      tw.frameArmed = true;
    }
  }
}
