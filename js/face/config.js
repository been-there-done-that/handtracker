// ALL thresholds and tunables for the Face Lab live here.
// Hand thresholds stay in ../config.js (CONFIG) and are reused unchanged.

export const FACE_CONFIG = {
  // Face model (FaceLandmarker). We support 1 face; 2 is only used to detect two-face mode.
  model: {
    numFaces: 2,
    delegate: "GPU",           // retried on CPU when GPU creation fails
  },

  // Smoothing. One Euro on all 478 landmarks, EMA on blendshape meters (display only).
  smoothing: {
    minCutoff: 1.0,
    beta: 0.5,
    dCutoff: 1.0,
    meterAlpha: 0.5,
  },

  // Hands: run hand detection on every Nth new video frame.
  hands: {
    everyNth: 1,
  },

  // Head pose (section 5.1). NOTE: verify signs on a real head before trusting the axes.
  head: {
    signs: { yaw: 1, pitch: 1, roll: 1 },
    lookAwayYawDeg: 30,
    lookAwayPitchDeg: 25,
    lookAwayMs: 500,          // limit exceeded this long -> LOOK_AWAY
    lookBackMs: 300,          // within limits this long -> LOOK_BACK
    faceLostAwayMs: 500,      // NOTE: face-lost counts as "away" through the same timer
  },

  // Distance from iris size (section 5.2)
  distance: {
    hfovDeg: 60,
    irisCm: 1.17,             // human iris ~11.7 mm across
    emaAlpha: 0.2,
  },

  // Eyes, blinks, winks (sections 5.3, 6)
  eyes: {
    closeOn: 0.5,             // blink blendshape above this = closed
    openBelow: 0.35,          // below this = open again (hysteresis)
    blinkMaxMs: 400,          // both closed then open within this = BLINK
    longBlinkMaxMs: 1500,     // both closed 400..1500 ms = LONG_BLINK
    eyesClosedMs: 2000,       // both closed this long = EYES_CLOSED
    blinkWindowMs: 60000,     // rolling window for blinks/min
    winkOtherMax: 0.3,        // the other eye must stay below this during a wink
    winkMinMs: 120,
    winkMaxMs: 1200,
    winkCooldownMs: 500,
    gazeClosedMax: 0.5,       // gaze is not updated while the eyes are closed
  },

  // Gaze (section 5.4)
  gaze: {
    gainX: 2.5,
    gainY: 1.5,
    minCutoff: 1.0,
    beta: 0.5,
    dCutoff: 1.0,
    onX: 0.30,
    releaseX: 0.20,
    onY: 0.35,
    releaseY: 0.25,
    stableMs: 250,            // label must hold this long before GAZE is emitted
    cooldownMs: 300,
  },

  // Nod / shake (section 6). Zigzag turn counting on the last 1.2 s.
  nod: {
    windowMs: 1200,
    minTurns: 2,
    minSwingDeg: 8,
    ratio: 0.5,               // other-axis range must be below this fraction
    cooldownMs: 1200,
  },
  shake: {
    windowMs: 1200,
    minTurns: 2,
    minSwingDeg: 10,
    ratio: 0.5,
    cooldownMs: 1200,
  },

  // History kept for nod/shake (section 6)
  historyMs: 2000,

  // Tilt (section 6). NOTE: TILT_RIGHT is roll > 0 (clockwise on screen); verify with the head axes.
  tilt: {
    onDeg: 15,
    holdMs: 300,
    rearmDeg: 8,
  },

  // Expression (section 5.6)
  expression: {
    debounceFrames: 4,
    // Heuristic thresholds, first match wins.
    surprisedJaw: 0.35, surprisedBrow: 0.35,
    kissPucker: 0.6,
    puffCheek: 0.4,
    happySmile: 0.5,
    angryBrowDown: 0.4, angrySmileMax: 0.2,
    sadFrown: 0.3, sadBrowInner: 0.2,
    mouthOpenJaw: 0.4,
  },

  // Edge events with hysteresis (section 6): name -> [on, off, cooldownMs]
  edges: {
    SMILE: { on: 0.5, off: 0.3, cooldownMs: 600 },
    MOUTH_OPEN: { on: 0.5, off: 0.3, cooldownMs: 600 },
    BROW_RAISE: { on: 0.5, off: 0.3, cooldownMs: 600 },
    FROWN: { on: 0.5, off: 0.3, cooldownMs: 600 },
    KISS: { on: 0.6, off: 0.4, cooldownMs: 600 },
    PUFF: { on: 0.4, off: 0.25, cooldownMs: 600 },
  },

  // Talking (section 6)
  talking: {
    jawLevel: 0.15,
    minCrossings: 4,
    windowMs: 1500,
    stopMs: 1000,
  },

  // Two-face mode (section 6.1)
  twoFaces: {
    enterFrames: 10,
    exitFrames: 10,
    lineEveryMs: 4000,
  },

  // Face mouse (section 10.2)
  faceMouse: {
    gain: 4.0,
    minCutoff: 0.8,
    beta: 0.3,
    mouthOn: 0.5,
    mouthOff: 0.3,
    dwellMs: 1200,
    targetRadius: 36,
    targetCount: 5,
    burstMs: 400,
    burstCount: 12,
  },

  // Gaze calibration (section 9)
  calibration: {
    growMs: 300,
    settleMs: 800,
    sampleMs: 1000,
    lambda: 1e-3,
    lostAbortMs: 1000,
    cursorMinCutoff: 0.5,
    cursorBeta: 0.0,
    cursorRadiusPx: 20,
    storageKey: "faceLab.gazeCalib",
  },

  // Combos (section 8)
  combos: {
    shhhMs: 300,
    shhhMouthRatio: 0.6,
    shhhCooldownMs: 1500,
    thinkingMs: 600,
    thinkingFaceRatio: 0.8,
    thinkingCooldownMs: 2000,
    facepalmMs: 300,
    facepalmBoxMaxAgeMs: 1000,
    facepalmCooldownMs: 2000,
    approvedMs: 300,
    approvedCooldownMs: 2000,
    winkPinchWindowMs: 500,
    winkPinchCooldownMs: 1000,
    ignoredLogEveryMs: 2000,
  },

  // Puppet (section 10.1)
  puppet: {
    cardW: 300,
    cardH: 340,
    margin: 20,
  },

  // Panel and layout (sections 3, 12)
  ui: {
    panelWidth: 340,
    panelHz: 15,
    fpsWindowMs: 1000,
    logMax: 40,
    toastMs: 1000,
    blendTop: 12,
    blendSortHz: 4,
    dprCap: 2,
  },

  // Initial toggles (section 12.9)
  settings: {
    hands: true,
    mesh: false,
    contours: true,
    irises: true,
    headAxes: true,
    smoothing: true,
    swapBlend: true,           // NOTE: verify by winking; see faceMetrics.js
    attentionGate: false,
    playground: 1,             // 0 off, 1 puppet, 2 face mouse
    debug: false,
    swapHandedness: true,      // hand lab default, reused for the hand pipeline
    flipPalm: false,
  },
};
