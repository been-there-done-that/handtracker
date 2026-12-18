// Tunables for the right-hand-only sample (right.html).

export const RCONFIG = {
  camera: { width: 1280, height: 720, frameRate: 60 },

  // HandLandmarker options. numHands stays 2 so a left hand in view cannot take the only
  // detection slot; the selector below picks the right hand out of the results.
  detection: {
    numHands: 2,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.6,
  },

  // Inference runs on a horizontally mirrored copy of the frame, which is what MediaPipe's
  // handedness classifier expects, so labels are used as-is. Flip this only if your camera
  // already delivers a mirrored image (key X at runtime).
  swapHandedness: false,

  // Right-hand lock (see selector.js).
  selector: {
    acquireScore: 0.75,   // P(right) a new hand needs before it can be locked
    acquireFrames: 3,     // consecutive frames it must hold that score
    evidenceAlpha: 0.2,   // EMA weight of each frame's handedness vote once locked
    dropBelow: 0.35,      // locked hand is released when its averaged P(right) falls below this
    matchRadius: 2.5,     // max centre jump per frame, in palm sizes
    minMatchRadius: 0.12, // ... but never less than this (normalized units)
    graceMs: 250,         // keep the lock this long while the hand is not detected
  },

  // One Euro filter, applied in video pixel units (so beta is per px/s).
  smoothing: {
    enabled: true,
    minCutoff: 1.2,
    beta: 0.02,
    dCutoff: 1.0,
  },
};
