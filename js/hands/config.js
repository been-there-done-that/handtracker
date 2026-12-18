// All tunables for the Hand Lab in one place.

export const CONFIG = {
  camera: { width: 1280, height: 720 },

  // GestureRecognizer options. VIDEO mode uses tracking between frames.
  detection: {
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  },

  // One Euro smoothing of the image landmarks.
  smoothing: {
    minCutoff: 1.0,
    beta: 0.5,
    dCutoff: 1.0,
    minCutoffRange: [0.1, 5],
    betaRange: [0, 5],
  },

  // Pinch: ratio = thumb-tip to finger-tip distance / palm width.
  pinch: {
    onRatio: 0.30,     // below this, a pinch can turn on
    offRatio: 0.45,    // above this, it turns off (hysteresis band between)
    onFrames: 2,       // consecutive frames below onRatio before it turns on
    offFrames: 3,      // consecutive frames above offRatio before it turns off
    calibrationMs: 1500,
  },

  // Palm facing tri-state. |normal z| below edgeLow = edge, above edgeHigh = palm/back.
  facing: {
    edgeLow: 0.25,
    edgeHigh: 0.35,
  },

  ui: {
    panelHz: 15,
    fpsWindowMs: 1000,
  },

  recorder: {
    maxFrames: 20000,
  },

  // Initial toggles.
  settings: {
    smoothing: true,
    // MediaPipe 1.x docs: handedness is the subject's hands; only a mirrored
    // input inverts it. We feed the raw unmirrored camera, so no swap by default.
    swapHandedness: false,
    flipPalm: false,
    debug: false,
  },
};
