// Palm facing, as a tri-state: "palm", "back" or "edge".
// The 2D-only version used to guess palm/back even when the hand was sideways,
// where the answer is genuinely undefined. Here the palm normal is computed in 3D
// (image landmarks carry a relative z), and its z component says how square the
// palm plane is to the camera: |z| near 1 = facing the camera, near 0 = edge-on.

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Signed z of the palm normal, normalized to [-1, 1] (sin of the plane angle).
// Positive/negative alone is meaningless without the hand's handedness.
export function palmNormalZ(lm) {
  const v1 = { x: lm[5].x - lm[0].x, y: lm[5].y - lm[0].y, z: lm[5].z - lm[0].z };
  const v2 = { x: lm[17].x - lm[0].x, y: lm[17].y - lm[0].y, z: lm[17].z - lm[0].z };
  const nz = v1.x * v2.y - v1.y * v2.x;
  const m = Math.hypot(v1.x, v1.y, v1.z) * Math.hypot(v2.x, v2.y, v2.z);
  if (m < 1e-12) return 0;
  return clamp(nz / m, -1, 1);
}

export function createFacingState() {
  return { facing: null };
}

// z: palmNormalZ(lm). handKey is the corrected handedness label.
// Returns { facing, confidence, angleDeg, z }.
export function updateFacing(st, z, handKey, flip, cfg) {
  const confidence = Math.abs(z);
  // The hand's own convention: Right hand palm -> negative z, Left hand the opposite.
  let isPalm = handKey === "Right" ? z < 0 : z > 0;
  if (flip) isPalm = !isPalm;

  let next = null;
  if (confidence < cfg.edgeLow) next = "edge";
  else if (confidence >= cfg.edgeHigh) next = isPalm ? "palm" : "back";
  // Between the two thresholds: keep whatever we had last frame.

  if (next) st.facing = next;
  else if (!st.facing) st.facing = "edge";

  return {
    facing: st.facing,
    confidence,
    angleDeg: Math.asin(clamp(confidence, 0, 1)) * 180 / Math.PI,
    z,
  };
}
