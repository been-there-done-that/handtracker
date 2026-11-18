// Per-frame geometry: finger curls, pinches, orientation, velocity, static pose classification.
// Pure functions except for the per-hand state object (see createHandState) that carries
// hysteresis and velocity between frames.

import { CONFIG } from "./config.js";

export const FINGERS = ["thumb", "index", "middle", "ring", "pinky"];
export const PINCH_FINGERS = ["index", "middle", "ring", "pinky"];
export const TIP = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };
const MCP = { index: 5, middle: 9, ring: 13, pinky: 17 };

export const POSE_EMOJI = {
  OK: "👌",
  PINCH: "🤏",
  THUMBS_UP: "👍",
  THUMBS_DOWN: "👎",
  OPEN_PALM: "🖐️",
  FIST: "✊",
  I_LOVE_YOU: "🤟",
  ROCK: "🤘",
  CALL_ME: "🤙",
  L_SHAPE: "👆(L)",
  PEACE: "✌️",
  POINT: "☝️",
  NONE: "·",
};

// MediaPipe built-in gesture name -> our pose name (section 5.5)
export const ML_TO_POSE = {
  Closed_Fist: "FIST",
  Open_Palm: "OPEN_PALM",
  Pointing_Up: "POINT",
  Thumb_Up: "THUMBS_UP",
  Thumb_Down: "THUMBS_DOWN",
  Victory: "PEACE",
  ILoveYou: "I_LOVE_YOU",
  None: "NONE",
};

const MAPPABLE_POSES = new Set(Object.values(ML_TO_POSE));

export function createHandState() {
  return {
    fingers: { thumb: "curled", index: "curled", middle: "curled", ring: "curled", pinky: "curled" },
    pinchActive: { index: false, middle: false, ring: false, pinky: false },
    palm: null,              // previous palm center, motion space
    t: null,                 // previous timestamp (s)
    vel: { x: 0, y: 0 },     // EMA-smoothed palm velocity, motion units/s
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function dist3(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

// Angle in degrees between two 3D vectors.
function angleDeg(u, v) {
  const dot = u.x * v.x + u.y * v.y + u.z * v.z;
  const mu = Math.sqrt(u.x * u.x + u.y * u.y + u.z * u.z);
  const mv = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (mu < 1e-9 || mv < 1e-9) return 0;
  return Math.acos(clamp(dot / (mu * mv), -1, 1)) * 180 / Math.PI;
}

// Bend at joint b for chain a -> b -> c: angle between (b - a) and (c - b). 0 when straight.
function bend(a, b, c) {
  return angleDeg(sub(b, a), sub(c, b));
}

// Curl per finger (0..1) from world landmarks, plus thumb tuck flag.
export function computeCurls(W, S) {
  const out = {};

  const thumbSum = bend(W[1], W[2], W[3]) + bend(W[2], W[3], W[4]);
  const tuckD = dist3(W[4], W[9]) / S;
  out.thumb = {
    curl: clamp(thumbSum / CONFIG.curl.thumbMaxDeg, 0, 1),
    tucked: tuckD < CONFIG.curl.thumbTuckRatio,
  };

  for (const f of ["index", "middle", "ring", "pinky"]) {
    const m = MCP[f];
    const sum = bend(W[0], W[m], W[m + 1]) +
                bend(W[m], W[m + 1], W[m + 2]) +
                bend(W[m + 1], W[m + 2], W[m + 3]);
    out[f] = { curl: clamp(sum / CONFIG.curl.fingerMaxDeg, 0, 1) };
  }
  return out;
}

// Hysteresis per finger. A tucked thumb counts as curled regardless of its joints.
// NOTE: the spec does not say whether the tuck rule should bypass hysteresis; we force curled.
export function updateFingerStates(curls, prev) {
  const next = {};
  for (const f of FINGERS) {
    const c = curls[f];
    if (f === "thumb" && c.tucked) next[f] = "curled";
    else if (c.curl < CONFIG.curl.extendOn) next[f] = "extended";
    else if (c.curl > CONFIG.curl.curlOn) next[f] = "curled";
    else next[f] = prev[f];
  }
  return next;
}

export function computePinches(W, S, prevActive) {
  const out = {};
  for (const f of PINCH_FINGERS) {
    const d = dist3(W[4], W[TIP[f]]) / S;
    const strength = clamp(
      1 - (d - CONFIG.pinch.strengthNear) / (CONFIG.pinch.strengthFar - CONFIG.pinch.strengthNear),
      0, 1);
    let active = prevActive[f];
    if (d < CONFIG.pinch.on) active = true;
    else if (d > CONFIG.pinch.off) active = false;
    out[f] = { d, strength, active };
  }
  return out;
}

// Roll in screen space: 0 = fingers up, positive = clockwise. Range -180..180.
export function rollDeg(wristS, midS) {
  const dx = midS.x - wristS.x;
  const dy = midS.y - wristS.y;
  return Math.atan2(dx, -dy) * 180 / Math.PI;
}

// Palm facing from unmirrored image coords.
// NOTE: verify sign on a real hand. Spec: Right hand cz < 0 -> palm; Left is the opposite.
export function palmFacing(lm, handKey, flip) {
  const v1x = lm[5].x - lm[0].x, v1y = lm[5].y - lm[0].y;
  const v2x = lm[17].x - lm[0].x, v2y = lm[17].y - lm[0].y;
  const cz = v1x * v2y - v1y * v2x;
  let palm = handKey === "Right" ? cz < 0 : cz > 0;
  if (flip) palm = !palm;
  return palm ? "palm" : "back";
}

// Screen-space direction of a vector: "up", "down", or null. Within thumbDirDeg of straight.
function directionOf(v) {
  const len = Math.sqrt(v.x * v.x + v.y * v.y);
  if (len < 1e-6) return null;
  const cosTol = Math.cos(CONFIG.pose.thumbDirDeg * Math.PI / 180);
  const uy = v.y / len;     // screen y grows downward
  if (-uy >= cosTol) return "up";
  if (uy >= cosTol) return "down";
  return null;
}

// Static pose classification, rules in section 5.4 order. Returns the first match.
export function classifyPose(fingers, pinchIndexActive, thumbDir) {
  const E = (f) => fingers[f] === "extended";
  const C = (f) => fingers[f] === "curled";
  const curledRest = C("index") && C("middle") && C("ring") && C("pinky");
  const allExt = E("thumb") && E("index") && E("middle") && E("ring") && E("pinky");

  if (pinchIndexActive && E("middle") && E("ring") && E("pinky")) return "OK";
  if (pinchIndexActive) return "PINCH";
  if (E("thumb") && curledRest && thumbDir === "up") return "THUMBS_UP";
  if (E("thumb") && curledRest && thumbDir === "down") return "THUMBS_DOWN";
  if (allExt) return "OPEN_PALM";
  if (curledRest) return "FIST";
  if (E("thumb") && E("index") && C("middle") && C("ring") && E("pinky")) return "I_LOVE_YOU";
  if (C("thumb") && E("index") && C("middle") && C("ring") && E("pinky")) return "ROCK";
  if (E("thumb") && C("index") && C("middle") && C("ring") && E("pinky")) return "CALL_ME";
  if (E("thumb") && E("index") && C("middle") && C("ring") && C("pinky")) return "L_SHAPE";
  if (E("index") && E("middle") && C("ring") && C("pinky")) return "PEACE";
  if (E("index") && C("middle") && C("ring") && C("pinky")) return "POINT";
  return "NONE";
}

// Compare our stable pose against MediaPipe's ML label. Returns "agree", "differ" or "na".
export function mlAgreement(pose, mlName) {
  if (!mlName || !MAPPABLE_POSES.has(pose)) return "na";
  return ML_TO_POSE[mlName] === pose ? "agree" : "differ";
}

// Full per-frame analysis of one hand.
//   inp: { key, score, lm (smoothed image points, 21), world (21 world points), mlGesture ({categoryName, score}|null),
//          flipPalm, vw, vh, toScreen(x, y) }
//   st:  per-hand state from createHandState(), mutated
//   t:   timestamp in seconds
export function analyzeHand(inp, st, t) {
  const { key, score, lm, flipPalm, vw, vh, toScreen } = inp;
  // NOTE: world landmarks should always be present; the image-space fallback is only a guard.
  const W = inp.world && inp.world.length === 21 ? inp.world : lm;

  const S = dist3(W[0], W[9]) || 1e-6;
  const curls = computeCurls(W, S);
  st.fingers = updateFingerStates(curls, st.fingers);
  const pinches = computePinches(W, S, st.pinchActive);
  st.pinchActive = {};
  for (const f of PINCH_FINGERS) st.pinchActive[f] = pinches[f].active;

  // Screen-space landmarks and pinch points (midpoint of 4 and the tip).
  const sp = lm.map((p) => toScreen(p.x, p.y));
  const pinchPoints = {};
  for (const f of PINCH_FINGERS) {
    pinchPoints[f] = {
      x: (sp[4].x + sp[TIP[f]].x) / 2,
      y: (sp[4].y + sp[TIP[f]].y) / 2,
    };
  }

  const roll = rollDeg(sp[0], sp[9]);
  const facing = palmFacing(lm, key, flipPalm);

  // Palm center = mean of 0, 5, 9, 13, 17. Motion space is mx = 1 - x, my = y.
  const cx = (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5;
  const cy = (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5;
  const palm = { x: 1 - cx, y: cy };
  const palmScreen = toScreen(cx, cy);

  // Proximity: wrist to middle MCP in motion space, aspect-corrected on x.
  const aspect = (vw || 1280) / (vh || 720);
  const pw = { x: 1 - lm[0].x, y: lm[0].y };
  const pm = { x: 1 - lm[9].x, y: lm[9].y };
  const proximity = Math.hypot((pw.x - pm.x) * aspect, pw.y - pm.y);
  const proximityNorm = clamp(
    (proximity - CONFIG.proximity.min) / (CONFIG.proximity.max - CONFIG.proximity.min), 0, 1);

  // Velocity: finite difference, then EMA.
  let vel = { x: st.vel.x, y: st.vel.y };
  if (st.palm && st.t !== null && t > st.t) {
    const dt = t - st.t;
    const raw = { x: (palm.x - st.palm.x) / dt, y: (palm.y - st.palm.y) / dt };
    const a = CONFIG.orientation.velocityEma;
    vel = { x: a * raw.x + (1 - a) * vel.x, y: a * raw.y + (1 - a) * vel.y };
  }
  st.palm = palm;
  st.t = t;
  st.vel = vel;
  const speed = Math.hypot(vel.x, vel.y);

  // Pose. Thumb direction uses the screen-space vector from joint 2 to tip 4.
  const thumbDir = directionOf({ x: sp[4].x - sp[2].x, y: sp[4].y - sp[2].y });
  const pose = classifyPose(st.fingers, pinches.index.active, thumbDir);
  const fingerCount = FINGERS.filter((f) => st.fingers[f] === "extended").length;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of sp) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const curlVals = {};
  for (const f of FINGERS) curlVals[f] = curls[f].curl;

  return {
    key,
    score,
    lm,                      // smoothed image points (also used for drawing via sp)
    sp,                      // screen-space points
    curl: curlVals,
    fingers: { ...st.fingers },
    fingerCount,
    pinch: pinches,          // { index: {d, strength, active}, middle, ring, pinky }
    pinchPoints,             // screen-space midpoint of 4 and each tip
    pinchPoint: pinchPoints.index,
    roll,
    facing,
    palm,                    // motion space
    palmScreen,              // screen space
    proximity,
    proximityNorm,
    vel,                     // motion units/s
    speed,
    pose,                    // raw pose; the stable pose is set by events.js
    mlGesture: inp.mlGesture ? { name: inp.mlGesture.categoryName, score: inp.mlGesture.score } : null,
    bbox: { minX, minY, maxX, maxY },
    tip: sp[8],
    stablePose: null,
    stableMs: 0,
  };
}
