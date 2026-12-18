// Pinch detection: thumb-tip to finger-tip distance, normalized by palm width so it
// does not depend on how far the hand is from the camera or how big the hand is.
// On top of the raw ratio: hysteresis (on/off thresholds) plus a frame debounce, so a
// single noisy frame can neither trigger nor drop a pinch.

export const PINCH_FINGERS = ["index", "middle", "ring", "pinky"];

export const TIP = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function dist3(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Width of the palm (index MCP to pinky MCP, in world meters). Stable while the
// fingers move, so it is a good scale reference for pinch distances.
export function palmWidth(world) {
  return dist3(world[5], world[17]);
}

// Thumb tip to the nearest joint of the given finger. When you pinch, the thumb pad
// often rests on the side of the finger between the tip and the DIP/PIP joints, so
// tip-to-tip alone reads far too large. Index 8 -> joints 8 (tip), 7 (DIP), 6 (PIP).
export function pinchDistance(world, tipIndex) {
  const thumb = world[TIP.thumb];
  let d = dist3(thumb, world[tipIndex]);
  d = Math.min(d, dist3(thumb, world[tipIndex - 1]));
  d = Math.min(d, dist3(thumb, world[tipIndex - 2]));
  return d;
}

// Nearest thumb-to-finger distance, divided by palm width.
export function pinchRatio(world, tipIndex) {
  const w = palmWidth(world);
  if (!(w > 1e-9)) return Infinity;
  return pinchDistance(world, tipIndex) / w;
}

export function createPinchState() {
  const fingers = {};
  for (const f of PINCH_FINGERS) fingers[f] = { active: false, below: 0, above: 0 };
  return { fingers };
}

function updateFinger(st, ratio, cfg) {
  if (ratio < cfg.onRatio) {
    st.below++;
    st.above = 0;
    if (st.below >= cfg.onFrames) st.active = true;
  } else if (ratio > cfg.offRatio) {
    st.above++;
    st.below = 0;
    if (st.above >= cfg.offFrames) st.active = false;
  } else {
    // Inside the hysteresis band: keep the current state, restart both counters.
    st.below = 0;
    st.above = 0;
  }
  const span = cfg.offRatio - cfg.onRatio;
  const strength = span > 1e-9 ? clamp((cfg.offRatio - ratio) / span, 0, 1) : 0;
  return { ratio, strength, active: st.active };
}

// ratios: { index, middle, ring, pinky } -> { index: {ratio, strength, active}, ... }
export function updatePinch(state, ratios, cfg) {
  const out = {};
  for (const f of PINCH_FINGERS) out[f] = updateFinger(state.fingers[f], ratios[f], cfg);
  return out;
}

// Turns the tightest ratio seen during a calibration pinch into thresholds.
// The on threshold sits slightly above the measured pinch; off is further out so
// releasing does not flicker.
export function calibratePinch(minRatio) {
  const onRatio = clamp(minRatio * 1.25, 0.15, 0.6);
  const offRatio = clamp(onRatio * 1.5, onRatio + 0.05, 0.9);
  return { onRatio, offRatio };
}
