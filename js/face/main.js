// Face Lab entry point: wires the modules together and owns the requestAnimationFrame loop
// (spec sections 2, 11, 12). Hand tracking uses ../tracker.js exactly as the hand lab does.

import { Tracker, classifyCameraError } from "../tracker.js";
import { FACE_CONFIG } from "./config.js";
import { FaceTracker } from "./faceTracker.js";
import { FaceMetrics, LandmarkSmoother } from "./faceMetrics.js";
import { FaceEvents } from "./faceEvents.js";
import { HandPipeline } from "./hands.js";
import { Combos } from "./combos.js";
import { GazeCalibration, regionName, drawCalibrationOverlay, drawGazeCursor } from "./calibration.js";
import { drawPuppet, puppetRect } from "./puppet.js";
import { FaceMouse } from "./faceMouse.js";
import { TwoFaceMode, FunnyMode } from "./funny.js";
import * as view from "./view.js";
import { Panel } from "./panel.js";
import { POSE_EMOJI } from "../gestures.js";

const video = document.getElementById("cam");
const canvas = document.getElementById("stage");
const overlayEl = document.getElementById("overlay");
const overlayText = document.getElementById("overlay-text");
const errorEl = document.getElementById("error");
const errorTitle = document.getElementById("error-title");
const errorText = document.getElementById("error-text");

// Shared settings. Hand lab defaults for handedness; smoothing is one switch for face and hands.
const settings = { ...FACE_CONFIG.settings };

const tracker = new Tracker();           // camera + GestureRecognizer (hands)
const faceTracker = new FaceTracker();   // FaceLandmarker
const smoother = new LandmarkSmoother();
const metrics = new FaceMetrics();
const faceEvents = new FaceEvents();
const handPipe = new HandPipeline();
const combos = new Combos();
const calib = new GazeCalibration();
const faceMouse = new FaceMouse();
const twoFace = new TwoFaceMode();
const funny = new FunnyMode();

const status = {
  face: "loading…",
  hands: "off",              // off | loading | ready | error
  handError: "",
};
let handLoad = null;          // promise while the hand model loads
const fpsCounter = { frames: 0, start: 0, fps: 0 };

// Per-frame state carried between camera frames.
const state = {
  frameCount: 0,
  faceCount: 0,
  faces: [],                  // raw faces from the last camera frame
  m: null,                    // metrics of the tracked face (null when none, or in two-face mode)
  lm: null,                   // smoothed landmarks for the tracked face
  faceBox: null,              // pixel box of the tracked face
  gazePt: null,               // calibrated gaze point, normalized 0..1
  region: null,
  nose: null,                 // mirrored normalized nose tip, for the face mouse
};

const panel = new Panel(document.getElementById("panel"), document.getElementById("toast"), {
  set: (key, value) => setSetting(key, value),
  button: (name) => buttonAction(name),
});

function overlay(text) {
  if (text) {
    overlayText.textContent = text;
    overlayEl.hidden = false;
  } else {
    overlayEl.hidden = true;
  }
}

function showError(title, message) {
  errorTitle.textContent = title;
  errorText.textContent = message;
  errorEl.hidden = false;
}

function faceSmoothParams() {
  const F = FACE_CONFIG.smoothing;
  return settings.smoothing ? { minCutoff: F.minCutoff, beta: F.beta, dCutoff: F.dCutoff } : null;
}

// Pixel-space bounding box of all landmarks (unmirrored).
function faceBoxOf(lm, vw, vh) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of lm) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x0: x0 * vw, y0: y0 * vh, x1: x1 * vw, y1: y1 * vh };
}

// Hand model: loaded on first use, shared by the start-up path and the K key.
function ensureHands() {
  if (tracker.recognizer) return Promise.resolve(true);
  if (!handLoad) {
    status.hands = "loading";
    handLoad = tracker.loadModel()
      .then(() => {
        status.hands = "ready";
        return true;
      })
      .catch((e) => {
        console.error(e);
        status.hands = "error";
        status.handError = (e && e.message) || String(e);
        handLoad = null;
        return false;
      });
  }
  return handLoad;
}

function setHands(on) {
  settings.hands = on;
  if (on) {
    ensureHands();
  } else {
    handPipe.reset();
    if (status.hands !== "loading") status.hands = tracker.recognizer ? "ready" : "off";
  }
}

function setPlayground(mode) {
  settings.playground = mode;
  if (mode === 2) {
    const nose = state.nose || { x: 0.5, y: 0.5 };
    const H = view.size().H;
    faceMouse.enter(nose, view.stageArea(panel.isVisible()), [puppetRect(H)], performance.now());
  }
}

// NOTE: "S" toggles smoothing (not in the spec's key list; matches the hand lab's S key).
function setSetting(key, value) {
  if (key === "hands") setHands(value);
  else if (key === "playground") setPlayground(value);
  else settings[key] = value;
  panel.syncSettings(settings);
}

function startCalibration() {
  if (!calib.active) calib.start(performance.now());
}

function zeroHead() {
  if (metrics.zeroHead() && state.nose) faceMouse.setNeutral(state.nose);
}

function buttonAction(name) {
  if (name === "calibrate") startCalibration();
  else if (name === "clearCalib") calib.clear();
  else if (name === "zero") zeroHead();
  else if (name === "hide") panel.toggleVisible();
  panel.syncSettings(settings);
}

function bindKeys() {
  window.addEventListener("keydown", (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      if (calib.active) calib.cancel("calibration cancelled");
      return;
    }
    switch (e.key.toLowerCase()) {
      case "k": setHands(!settings.hands); break;
      case "m": settings.mesh = !settings.mesh; break;
      case "s": settings.smoothing = !settings.smoothing; break;
      case "c": startCalibration(); break;
      case "z": zeroHead(); break;
      case "d": settings.debug = !settings.debug; break;
      case "h": panel.toggleVisible(); break;
      case "0": setPlayground(0); break;
      case "1": setPlayground(1); break;
      case "2": setPlayground(2); break;
      default: return;
    }
    panel.syncSettings(settings);
  });
}

// Runs everything that depends on a new camera frame: face, hands, events, combos, playgrounds.
// Returns the list of events to log (in order) for this frame.
function processFrame(frame, now, area) {
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const t = now / 1000;
  state.frameCount++;
  state.faces = frame.faces;
  state.faceCount = frame.faces.length;

  const log = [];
  const tEvents = twoFace.update(frame.faces.length);
  if (tEvents.length) {
    // Entering or leaving two-face mode: start the face state fresh.
    faceEvents.reset();
    metrics.reset();
    smoother.reset();
    calib.resetCursor();
    log.push(...tEvents);
  }
  const inTwo = twoFace.active;

  // Face: metrics and events (paused in two-face mode).
  let faceEvs = [];
  state.m = null;
  state.lm = null;
  state.faceBox = null;
  if (!inTwo) {
    if (frame.faces.length > 0) {
      const face = frame.faces[0];
      state.lm = smoother.apply(face.landmarks, t, faceSmoothParams());
      state.m = metrics.update(state.lm, face.blendshapes, face.matrix, vw, vh, t, settings.swapBlend);
      state.faceBox = faceBoxOf(state.lm, vw, vh);
      state.nose = { x: 1 - state.lm[1].x, y: state.lm[1].y };
      faceEvs = faceEvents.update(state.m, now);
    } else {
      smoother.reset();
      metrics.reset();
      state.nose = null;
      faceEvs = faceEvents.update(null, now);
    }
  }
  log.push(...faceEvs);

  // Hands: every Nth new camera frame, only when enabled and loaded.
  let handEvs = [];
  if (settings.hands && tracker.recognizer && state.frameCount % FACE_CONFIG.hands.everyNth === 0) {
    const hres = tracker.detect();
    if (hres) {
      handPipe.process(hres, now, video, settings);
      handEvs = handPipe.events(now, vw / vh);
    }
  }

  // Combos. The expression only counts while a face is tracked.
  const expression = state.m ? faceEvents.exprStable : "NEUTRAL";
  const comboEvs = combos.update({
    now, vw, vh,
    face: state.lm,
    faceBox: state.faceBox,
    expression: expression || "NEUTRAL",
    hands: handPipe.hands,
    handEvents: handEvs,
    faceEvents: faceEvs,
  });

  // Attention gate: hand and combo events are kept out of the log while not looking.
  const gateOn = settings.attentionGate && !faceEvents.attention;
  const gated = combos.gate(handEvs.concat(comboEvs), now, gateOn);
  log.push(...gated.shown);
  if (gated.note) log.push(gated.note);

  // Face mouse gets raw events (it is not gated).
  let playEvs = [];
  if (!inTwo && settings.playground === 2) {
    playEvs = faceMouse.update(now, {
      nose: state.nose,
      area,
      avoid: [puppetRect(view.size().H)],
      events: handEvs.concat(faceEvs),
      jawOpen: state.m ? state.m.mouth.jawOpen : 0,
    });
  }
  log.push(...playEvs);

  // Calibration consumes samples from the tracked face (not in two-face mode).
  const sample = state.m && !inTwo
    ? { gx: state.m.gaze.rawX, gy: state.m.gaze.rawY, yaw: state.m.pose.yaw, pitch: state.m.pose.pitch }
    : null;
  if (calib.active) calib.update(now, sample);
  state.gazePt = calib.calibrated ? calib.gazePoint(sample, now) : null;
  state.region = state.gazePt ? regionName(state.gazePt.x, state.gazePt.y) : null;

  return log;
}

function loop(now) {
  requestAnimationFrame(loop);

  fpsCounter.frames++;
  if (now - fpsCounter.start >= FACE_CONFIG.ui.fpsWindowMs) {
    fpsCounter.fps = fpsCounter.frames * 1000 / (now - fpsCounter.start);
    fpsCounter.frames = 0;
    fpsCounter.start = now;
  }

  view.layout(video.videoWidth, video.videoHeight);
  const { W, H } = view.size();
  const panelVisible = panel.isVisible();
  const area = view.stageArea(panelVisible);

  // New camera frame -> process. The face and hand detectors each skip frames already seen.
  const frame = faceTracker.detect(video);
  if (frame) {
    const log = processFrame(frame, now, area);
    if (log.length) {
      panel.addEvents(log);
      panel.showToast(log[log.length - 1]);
    }
  }

  // Draw, in the order of spec section 11.
  const ctx = view.getContext();
  const m = state.m;
  const lm = state.lm;
  const inTwo = twoFace.active;
  const gateOn = settings.attentionGate && !faceEvents.attention;
  view.drawVideo(video);
  if (m && lm && !inTwo) {
    view.drawFaceLayers(lm, m, settings);
    view.drawFaceLabel(lm, m, faceEvents.attention);
  }
  if (settings.hands) view.drawHands(handPipe.hands, gateOn);

  const handEmoji = { Left: null, Right: null };
  if (settings.hands) {
    for (const key of ["Left", "Right"]) {
      const h = handPipe.hands[key];
      if (h) handEmoji[key] = POSE_EMOJI[h.stablePose || h.pose] || "·";
    }
  }
  if (settings.playground === 1) {
    drawPuppet(ctx, m, { twoFace: inTwo, handEmoji, H });
  } else if (settings.playground === 2 && !inTwo) {
    faceMouse.draw(ctx, now, area);
  }

  if (calib.active) {
    drawCalibrationOverlay(ctx, calib, now, W, H);
  } else if (state.gazePt && !inTwo) {
    drawGazeCursor(ctx, state.gazePt, W, H);
  }

  // NOTE: in two-face mode hands keep running (spec pauses only face metrics, events, playgrounds).
  if (inTwo) funny.draw(ctx, state.faces, view.toScreen, now, W, H);
  if (settings.debug && m && lm && !inTwo) view.drawDebug(lm);

  panel.update(buildSnapshot(now, inTwo, panelVisible), now);
}

function buildSnapshot(now, inTwo, panelVisible) {
  const faceText = `${status.face}${faceTracker.delegate ? ` · ${faceTracker.delegate}` : ""} · ${faceTracker.inferenceMs.toFixed(0)} ms`;
  let handText = "off";
  if (status.hands === "loading") handText = "loading…";
  else if (status.hands === "error") handText = `error: ${status.handError}`;
  else if (status.hands === "ready") handText = `ready · ${tracker.delegate} · ${tracker.inferenceMs.toFixed(0)} ms`;
  return {
    face: { text: faceText },
    hands: { text: handText },
    fps: fpsCounter.fps,
    faceCount: state.faceCount,
    twoFace: inTwo,
    m: state.m,
    attention: faceEvents.attention,
    blinkCount: faceEvents.blinkCount,
    blinksPerMin: faceEvents.blinksPerMin(now),
    expr: { name: state.m ? faceEvents.exprStable || "NEUTRAL" : "NEUTRAL", since: faceEvents.exprSince },
    talking: faceEvents.talking,
    handsObj: handPipe.hands,
    handsOn: settings.hands,
    calib: {
      calibrated: calib.calibrated,
      active: calib.active,
      message: calib.message,
      progress: calib.progress(),
    },
    region: state.region,
    settings,
    panelVisible,
  };
}

async function start() {
  view.init(canvas);
  bindKeys();
  panel.syncSettings(settings);
  window.faceLab = { settings, faceEvents, calib, handPipe, metrics };

  overlay("starting camera…");
  try {
    await tracker.startCamera(video);
  } catch (e) {
    console.error(e);
    const { title, message } = classifyCameraError(e);
    showError(title, message);
    return;
  }

  // NOTE: if the face model fails, the lab stops with an error (there is nothing to show without it).
  // Hands are optional and fall back to face-only.
  overlay("loading face model…");
  try {
    await faceTracker.loadModel();
    status.face = "ready";
  } catch (e) {
    console.error(e);
    status.face = "error";
    showError("Face model failed to load", (e && e.message) || String(e));
    return;
  }

  if (settings.hands) {
    overlay("loading hand model…");
    // Hands are optional: on failure the lab keeps running face-only and the panel shows the error.
    await ensureHands();
  }

  overlay(null);
  fpsCounter.start = performance.now();
  requestAnimationFrame(loop);
}

start();
