// ALL thresholds and tunables for Gesture Lab live here.
// Motion-space units: mx = 1 - x, my = y (normalized 0..1, +x = user's right, +y = down).

export const CONFIG = {
  camera: { width: 1280, height: 720 },

  // GestureRecognizer options (section 2)
  detection: {
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  },

  // One Euro filter defaults (section 4). Slider ranges are used by the settings UI.
  smoothing: {
    minCutoff: 1.0,
    beta: 0.5,
    dCutoff: 1.0,
    minCutoffRange: [0.1, 5],
    betaRange: [0, 5],
  },

  // Finger curl and thumb tuck (section 5.1)
  curl: {
    fingerMaxDeg: 240,
    thumbMaxDeg: 90,
    thumbTuckRatio: 0.55,
    extendOn: 0.30,
    curlOn: 0.55,
  },

  // Pinches (section 5.2)
  pinch: {
    strengthNear: 0.15,
    strengthFar: 0.70,
    on: 0.25,
    off: 0.38,
  },

  // Static pose classification (section 5.4)
  pose: {
    stableFrames: 4,      // consecutive raw frames before the stable pose changes
    thumbDirDeg: 45,      // THUMBS_UP / THUMBS_DOWN tolerance around straight up/down
  },

  // Orientation, proximity, velocity (section 5.3)
  orientation: {
    velocityEma: 0.5,
  },
  proximity: {
    min: 0.1,
    max: 0.45,
  },

  // Temporal history kept per hand (section 6)
  history: {
    ms: 1500,
  },

  // Swipes (section 6)
  swipe: {
    windowMs: 300,
    minDisp: 0.22,
    dominance: 2,
    minPeakSpeed: 1.2,
    cooldownMs: 700,
  },

  // Wave (section 6)
  wave: {
    windowMs: 1200,
    minReversals: 3,
    minSegment: 0.04,
    velDeadzone: 0.05,    // NOTE: not in spec; ignores x-velocity noise near zero
    cooldownMs: 1500,
  },

  // Pinch click / drag (section 6)
  pinchClick: {
    maxMs: 350,
    maxMove: 0.03,
  },
  drag: {
    minMove: 0.03,
  },

  // Hold (section 6)
  hold: {
    ms: 1000,
  },

  // Push, experimental (section 6)
  push: {
    windowMs: 300,
    rise: 0.18,
    cooldownMs: 800,
  },

  // Two-hand events (section 6)
  twoHand: {
    clapDistance: 0.12,
    clapShrinkPerSec: 1.0,
    clapWindowMs: 100,
    clapCooldownMs: 800,
    historyMs: 300,
  },

  // Event log and toast (section 6)
  log: {
    maxEntries: 40,
    toastMs: 1000,
  },

  // Panel and render (sections 9, 10)
  ui: {
    panelWidth: 340,
    panelHz: 15,
    fpsWindowMs: 1000,
  },

  // Playground (section 8)
  playground: {
    boxSize: 160,
    alpha: 0.8,
    colors: ["#ff6b6b", "#4d96ff", "#6bcb77"],
    positions: [0.3, 0.5, 0.7],   // fraction of the usable width (canvas minus panel)
    scaleMin: 0.3,
    scaleMax: 3,
  },

  // Initial toggles (section 9). Smoothing sliders come from CONFIG.smoothing.
  settings: {
    smoothing: true,
    swapHandedness: true,
    flipPalm: false,
    playground: true,
    debug: false,
  },
};
