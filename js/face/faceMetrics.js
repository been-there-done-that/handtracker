// Per-frame face geometry and blendshape metrics (spec section 5).
// No DOM access here, so this file can run under plain node for smoke tests.
//
// Coordinate spaces used below:
//   pixel space    P(i) = { x: lm[i].x * vw, y: lm[i].y * vh }   (unmirrored)
//   mirrored px    M(p) = { x: vw - p.x, y: p.y }                 (what the user sees)

import { FACE_CONFIG } from "./config.js";
import { OneEuroFilter } from "../smoothing.js";

const RAD = Math.PI / 180;

// Eye geometry. A and B are the two eye contours as MediaPipe names them; we do not trust
// their names for left/right. Each eye has its corners, EAR set, iris center and iris edges.
const EYE_A = { outer: 33, inner: 133, ear: [33, 160, 158, 133, 153, 144], irisIdx: 468, irisEdges: [469, 471] };
const EYE_B = { outer: 263, inner: 362, ear: [362, 385, 387, 263, 373, 380], irisIdx: 473, irisEdges: [474, 476] };

const MOUTH = { upper: 13, lower: 14, cornerA: 61, cornerB: 291 };

// Pixel-space point of landmark i.
function P(lm, i, vw, vh) {
  return { x: lm[i].x * vw, y: lm[i].y * vh };
}
// Mirrored pixel point (screen space, in pixels).
function M(p, vw) {
  return { x: vw - p.x, y: p.y };
}
function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function mid(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function mean(arr) {
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

// Eye aspect ratio on a 6-point set [p1..p6] (pixel space).
function ear(lm, idx, vw, vh) {
  const p = idx.map((i) => P(lm, i, vw, vh));
  const vertical = dist(p[1], p[5]) + dist(p[2], p[4]);
  const horizontal = 2 * dist(p[0], p[3]);
  return horizontal > 1e-6 ? vertical / horizontal : 0;
}

// Head pose from the 4x4 column-major facial transformation matrix. Returns degrees.
// NOTE: verify signs on a real head. Intended: yaw + = turn toward the user's right (screen right),
// pitch + = look up, roll + = head tilted clockwise on screen. Signs come from FACE_CONFIG.head.signs.
export function headPose(d) {
  const r00 = d[0], r10 = d[1], r20 = d[2], r21 = d[6], r22 = d[10];
  const pitch = Math.atan2(r21, r22) / RAD;
  const yaw = Math.atan2(-r20, Math.sqrt(r21 * r21 + r22 * r22)) / RAD;
  const roll = Math.atan2(r10, r00) / RAD;
  const s = FACE_CONFIG.head.signs;
  return { yaw: yaw * s.yaw, pitch: pitch * s.pitch, roll: roll * s.roll };
}

// Swaps a blendshape name between its Left and Right form. Other names are unchanged.
export function swapName(name) {
  if (name.endsWith("Left")) return name.slice(0, -4) + "Right";
  if (name.endsWith("Right")) return name.slice(0, -5) + "Left";
  return name;
}

// Returns a copy of the blendshape object where every Left/Right pair is exchanged.
// Afterwards bs.eyeBlinkLeft means the user's left eye.
export function swapBlendshapes(raw) {
  const out = {};
  for (const name of Object.keys(raw)) out[swapName(name)] = raw[name];
  return out;
}

// One Euro filters for all 478 face landmarks (x, y, z). Own array because createLandmarkFilters
// in ../smoothing.js is sized for 21 hand points.
export class LandmarkSmoother {
  constructor() {
    this.filters = null;
  }

  reset() {
    this.filters = null;
  }

  // params: { minCutoff, beta, dCutoff } or null to bypass smoothing.
  // Returns an array of {x, y, z}. Filters reset when bypassed so re-enabling does not jump.
  apply(pts, t, params) {
    if (!params) {
      this.filters = null;
      return pts.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    }
    if (!this.filters) {
      this.filters = Array.from({ length: pts.length * 3 }, () => new OneEuroFilter());
    }
    const out = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const vals = [p.x, p.y, p.z];
      const res = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const f = this.filters[i * 3 + k];
        f.minCutoff = params.minCutoff;
        f.beta = params.beta;
        f.dCutoff = params.dCutoff;
        res[k] = f.filter(vals[k], t);
      }
      out[i] = { x: res[0], y: res[1], z: res[2] };
    }
    return out;
  }
}

// Exponential moving average over named numbers. Used for display meters only.
export class EmaBag {
  constructor(alpha) {
    this.alpha = alpha;
    this.values = {};
  }

  reset() {
    this.values = {};
  }

  // Takes an object of numbers and returns an object with the same keys, smoothed.
  update(obj) {
    const out = {};
    for (const key of Object.keys(obj)) {
      const v = obj[key];
      const prev = this.values[key];
      const next = prev === undefined ? v : this.alpha * v + (1 - this.alpha) * prev;
      this.values[key] = next;
      out[key] = next;
    }
    return out;
  }
}

// Hysteresis for one signed axis. pos/neg are the labels; on/release are magnitudes.
function axisLabel(prev, v, pos, neg, on, release) {
  if (prev === pos) return v > release ? pos : v < -on ? neg : "";
  if (prev === neg) return v < -release ? neg : v > on ? pos : "";
  return v > on ? pos : v < -on ? neg : "";
}

// Expression from the metrics object (first match wins, section 5.6).
export const EXPRESSION_EMOJI = {
  SURPRISED: "😮",
  KISS: "😗",
  PUFF: "🐡",
  HAPPY: "😀",
  ANGRY: "😠",
  SAD: "😢",
  MOUTH_OPEN: "😲",
  NEUTRAL: "😐",
};

export function classifyExpression(m) {
  const E = FACE_CONFIG.expression;
  const jaw = m.mouth.jawOpen;
  const brow = m.brow;
  if (jaw > E.surprisedJaw && brow.browRaise > E.surprisedBrow) return "SURPRISED";
  if (m.mouth.pucker > E.kissPucker) return "KISS";
  if (m.mouth.cheekPuff > E.puffCheek) return "PUFF";
  if (m.mouth.smile > E.happySmile) return "HAPPY";
  if (brow.browDown > E.angryBrowDown && m.mouth.smile < E.angrySmileMax) return "ANGRY";
  if (m.mouth.frown > E.sadFrown && brow.browInnerUp > E.sadBrowInner) return "SAD";
  if (jaw > E.mouthOpenJaw) return "MOUTH_OPEN";
  return "NEUTRAL";
}

// Stateful per-face metrics: head zero, gaze filters and hysteresis, distance EMA, meter EMA.
export class FaceMetrics {
  constructor() {
    this.zero = { yaw: 0, pitch: 0, roll: 0 };
    this.lastRaw = null;
    this.gazeFilterX = new OneEuroFilter(FACE_CONFIG.gaze.minCutoff, FACE_CONFIG.gaze.beta, FACE_CONFIG.gaze.dCutoff);
    this.gazeFilterY = new OneEuroFilter(FACE_CONFIG.gaze.minCutoff, FACE_CONFIG.gaze.beta, FACE_CONFIG.gaze.dCutoff);
    this.gazeLabel = "CENTER";
    this.gazeHx = "";
    this.gazeHy = "";
    this.gazeU = { x: 0, y: 0 };      // last gaze values, held while the eyes are closed
    this.distanceCm = null;
    this.meterEma = new EmaBag(FACE_CONFIG.smoothing.meterAlpha);
    this.bsEma = new EmaBag(FACE_CONFIG.smoothing.meterAlpha);
  }

  // Forget per-face temporal state (called when the face is lost).
  reset() {
    this.gazeFilterX.reset();
    this.gazeFilterY.reset();
    this.gazeHx = "";
    this.gazeHy = "";
    this.gazeLabel = "CENTER";
    this.distanceCm = null;
    this.meterEma.reset();
    this.bsEma.reset();
    this.lastRaw = null;
  }

  // Current raw head pose becomes the neutral pose. Returns false when there is no face yet.
  zeroHead() {
    if (!this.lastRaw) return false;
    this.zero = { ...this.lastRaw };
    return true;
  }

  // lm: smoothed landmarks (478). rawBs: unswapped blendshape object. matrix: 16 numbers or null.
  // vw, vh: video size. t: seconds. swap: swap Left/Right blendshapes (settings.swapBlend).
  update(lm, rawBs, matrix, vw, vh, t, swap) {
    // NOTE: verify by winking. Input is unmirrored, so blendshape Left/Right may be the opposite eye;
    // settings.swapBlend (default ON) makes eyeBlinkLeft mean the user's left eye.
    const B = swap ? swapBlendshapes(rawBs) : rawBs;
    const b = (name) => (B[name] !== undefined ? B[name] : 0);
    const avg = (a, c) => (b(a) + b(c)) / 2;

    // Head pose
    const rawPose = matrix ? headPose(matrix) : { yaw: 0, pitch: 0, roll: 0 };
    this.lastRaw = rawPose;
    const pose = {
      yaw: rawPose.yaw - this.zero.yaw,
      pitch: rawPose.pitch - this.zero.pitch,
      roll: rawPose.roll - this.zero.roll,
    };

    // Eyes: pair irises with eye contours by nearest corner midpoint (lowest total distance).
    // NOTE: irises are paired with eye contours by the lowest total distance to the corner midpoints,
    // so both irises cannot land on the same eye. The spec asks for nearest-per-iris; this avoids a clash.
    const midA = mid(M(P(lm, EYE_A.outer, vw, vh), vw), M(P(lm, EYE_A.inner, vw, vh), vw));
    const midB = mid(M(P(lm, EYE_B.outer, vw, vh), vw), M(P(lm, EYE_B.inner, vw, vh), vw));
    const irisM = (idx) => M(P(lm, idx, vw, vh), vw);
    const costAsIs = dist(irisM(468), midA) + dist(irisM(473), midB);
    const costSwapped = dist(irisM(473), midA) + dist(irisM(468), midB);
    const eyeA = { ...EYE_A, iris: costAsIs <= costSwapped ? 468 : 473 };
    const eyeB = { ...EYE_B, iris: costAsIs <= costSwapped ? 473 : 468 };
    eyeA.edges = eyeA.iris === 468 ? [469, 471] : [474, 476];
    eyeB.edges = eyeB.iris === 468 ? [469, 471] : [474, 476];

    // The user's left eye is the one further left on screen (smaller mirrored x).
    const aIsLeft = midA.x < midB.x;
    const eyeL = aIsLeft ? eyeA : eyeB;
    const eyeR = aIsLeft ? eyeB : eyeA;

    const eyeInfo = (eye, blink) => {
      const e = ear(lm, eye.ear, vw, vh);
      return { ear: e, blink, openness: 1 - blink };
    };
    const blinkL = b("eyeBlinkLeft");
    const blinkR = b("eyeBlinkRight");
    const eyes = { L: eyeInfo(eyeL, blinkL), R: eyeInfo(eyeR, blinkR) };

    // Gaze (horizontal): iris position along the eye, in mirrored pixel space.
    const horizontalT = (eye) => {
      const outerM = M(P(lm, eye.outer, vw, vh), vw);
      const innerM = M(P(lm, eye.inner, vw, vh), vw);
      const c1 = outerM.x < innerM.x ? outerM : innerM;
      const c2 = outerM.x < innerM.x ? innerM : outerM;
      const iris = irisM(eye.iris);
      const vx = c2.x - c1.x, vy = c2.y - c1.y;
      const len2 = vx * vx + vy * vy;
      if (len2 < 1e-6) return 0.5;
      return ((iris.x - c1.x) * vx + (iris.y - c1.y) * vy) / len2;
    };
    const tAvg = (horizontalT(eyeL) + horizontalT(eyeR)) / 2;
    const G = FACE_CONFIG.gaze;
    let gxU = (tAvg - 0.5) * 2 * G.gainX;
    const verticalRaw = (avg("eyeLookDownLeft", "eyeLookDownRight") - avg("eyeLookUpLeft", "eyeLookUpRight"));
    let gyU = verticalRaw * G.gainY;

    // Gaze is frozen while either eye is closed; the last value is held.
    const closed = Math.max(blinkL, blinkR) > FACE_CONFIG.eyes.gazeClosedMax;
    if (!closed) {
      gxU = this.gazeFilterX.filter(gxU, t);
      gyU = this.gazeFilterY.filter(gyU, t);
      this.gazeU = { x: gxU, y: gyU };
      this.gazeHx = axisLabel(this.gazeHx, clamp(gxU, -1, 1), "RIGHT", "LEFT", G.onX, G.releaseX);
      this.gazeHy = axisLabel(this.gazeHy, clamp(gyU, -1, 1), "DOWN", "UP", G.onY, G.releaseY);
      const parts = [this.gazeHy, this.gazeHx].filter(Boolean);
      this.gazeLabel = parts.length ? parts.join("-") : "CENTER";
    }
    const gaze = {
      gx: clamp(this.gazeU.x, -1, 1),
      gy: clamp(this.gazeU.y, -1, 1),
      rawX: this.gazeU.x,       // unclamped, used by calibration
      rawY: this.gazeU.y,
      label: this.gazeLabel,
      held: closed,
    };

    // Iris centers and radii for drawing (pixel space, unmirrored).
    const irisInfo = (eye) => {
      const c = P(lm, eye.iris, vw, vh);
      const e0 = P(lm, eye.edges[0], vw, vh), e1 = P(lm, eye.edges[1], vw, vh);
      return { x: c.x, y: c.y, r: dist(e0, e1) / 2 };
    };
    const irisL = irisInfo(eyeL);
    const irisR = irisInfo(eyeR);

    // Distance from the camera: iris size in pixels, pinhole model.
    const irisPx = (dist(P(lm, 469, vw, vh), P(lm, 471, vw, vh)) +
                    dist(P(lm, 474, vw, vh), P(lm, 476, vw, vh))) / 2;
    if (irisPx > 1) {
      const focalPx = (vw / 2) / Math.tan((FACE_CONFIG.distance.hfovDeg / 2) * RAD);
      const cm = focalPx * FACE_CONFIG.distance.irisCm / irisPx;
      const a = FACE_CONFIG.distance.emaAlpha;
      this.distanceCm = this.distanceCm === null ? cm : a * cm + (1 - a) * this.distanceCm;
    }

    // Mouth geometry
    const mouthAspect = dist(P(lm, MOUTH.upper, vw, vh), P(lm, MOUTH.lower, vw, vh)) /
                        Math.max(1e-6, dist(P(lm, MOUTH.cornerA, vw, vh), P(lm, MOUTH.cornerB, vw, vh)));

    const mouth = {
      jawOpen: b("jawOpen"),
      smile: avg("mouthSmileLeft", "mouthSmileRight"),
      frown: avg("mouthFrownLeft", "mouthFrownRight"),
      pucker: b("mouthPucker"),
      funnel: b("mouthFunnel"),
      cheekPuff: b("cheekPuff"),
      mouthLeft: b("mouthLeft"),
      mouthRight: b("mouthRight"),
      lipPress: avg("mouthPressLeft", "mouthPressRight"),
      aspect: mouthAspect,
    };
    const brow = {
      browInnerUp: b("browInnerUp"),
      browRaise: Math.max(b("browInnerUp"), avg("browOuterUpLeft", "browOuterUpRight")),
      browDown: avg("browDownLeft", "browDownRight"),
    };
    const sneer = avg("noseSneerLeft", "noseSneerRight");
    const squint = avg("eyeSquintLeft", "eyeSquintRight");
    const wide = avg("eyeWideLeft", "eyeWideRight");

    // Flat numbers for display smoothing (meters).
    const meters = {
      yaw: pose.yaw, pitch: pose.pitch, roll: pose.roll,
      openL: eyes.L.openness, openR: eyes.R.openness,
      squint, wide,
      gx: gaze.gx, gy: gaze.gy,
      jawOpen: mouth.jawOpen, smile: mouth.smile, frown: mouth.frown,
      pucker: mouth.pucker, funnel: mouth.funnel, cheekPuff: mouth.cheekPuff,
      browRaise: brow.browRaise, browDown: brow.browDown, sneer,
      lipPress: mouth.lipPress, mouthLeft: mouth.mouthLeft, mouthRight: mouth.mouthRight,
    };
    const ds = this.meterEma.update(meters);
    const dsBs = this.bsEma.update(rawBs);   // raw names, for the blendshape list

    const m = {
      pose,
      rawPose,
      matrix,
      distanceCm: this.distanceCm,
      eyes,
      eyeGeom: { L: eyeL, R: eyeR },
      irises: { L: irisL, R: irisR },
      gaze,
      mouth,
      brow,
      sneer,
      squint,
      wide,
      B,                       // swapped blendshapes (raw names are in rawBs)
      rawBs,
      ds,                      // EMA-smoothed meters for display
      dsBs,                    // EMA-smoothed raw blendshapes for display
      expression: null,
    };
    m.expression = classifyExpression(m);
    return m;
  }
}
