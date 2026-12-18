// Hand Lab: wires the tracker, pinch/facing engines, view, panel and recorder together.

import { CONFIG } from "./config.js";
import { HandTracker, classifyCameraError } from "./tracker.js";
import { createLandmarkFilters, smoothLandmarks } from "./filter.js";
import { PINCH_FINGERS, TIP, pinchRatio, pinchDistance, palmWidth, createPinchState, updatePinch, calibratePinch } from "./pinch.js";
import { palmNormalZ, createFacingState, updateFacing } from "./facing.js";
import { Recorder } from "./recorder.js";
import * as view from "./view.js";
import * as panel from "./panel.js";

const settings = {
  ...CONFIG.settings,
  minCutoff: CONFIG.smoothing.minCutoff,
  beta: CONFIG.smoothing.beta,
};
// Mutable pinch thresholds: updated by calibration.
const pinchCfg = { ...CONFIG.pinch };

const video = document.getElementById("cam");
const canvas = document.getElementById("stage");

const tracker = new HandTracker();
const recorder = new Recorder(CONFIG.recorder.maxFrames);

const tracks = { Left: null, Right: null };
const hands = { Left: null, Right: null };

const status = { model: "loading…", delegate: null };
const fpsCounter = { frames: 0, start: 0, fps: 0 };
const calibration = { active: false, start: 0, minRatio: Infinity, minFinger: null };

let ctx = null;

// Turns the recognizer result into hands: handedness fix, dedupe, smoothing, pinch, facing.
function processResult(result, now) {
  const t = now / 1000;
  const lms = result.landmarks;
  const worlds = result.worldLandmarks;
  const hd = result.handedness;
  const gs = result.gestures;

  // One detection per corrected label (higher score wins).
  const best = {};
  for (let i = 0; i < lms.length; i++) {
    const cat = hd[i] && hd[i][0];
    if (!cat) continue;
    let label = cat.categoryName;
    if (settings.swapHandedness) label = label === "Left" ? "Right" : "Left";
    if (!best[label] || cat.score > best[label].score) best[label] = { i, score: cat.score };
  }

  for (const key of ["Left", "Right"]) {
    hands[key] = null;
    if (!best[key]) tracks[key] = null; // hand gone: reset filters and state
  }

  const smoothParams = settings.smoothing
    ? { minCutoff: settings.minCutoff, beta: settings.beta, dCutoff: CONFIG.smoothing.dCutoff }
    : null;

  for (const label of Object.keys(best)) {
    const { i, score } = best[label];
    if (!tracks[label]) {
      tracks[label] = {
        filters: createLandmarkFilters(),
        pinch: createPinchState(),
        facing: createFacingState(),
        lastPinch: false,
      };
    }
    const tr = tracks[label];
    const lm = smoothLandmarks(tr.filters, lms[i], t, smoothParams);
    const hasWorld = worlds[i] && worlds[i].length === 21;
    const world = hasWorld ? worlds[i] : lm;

    const ratios = {};
    for (const f of PINCH_FINGERS) ratios[f] = pinchRatio(world, TIP[f]);
    const pinch = updatePinch(tr.pinch, ratios, pinchCfg);
    const facing = updateFacing(tr.facing, palmNormalZ(lm), label, settings.flipPalm, CONFIG.facing);

    const sp = lm.map((p) => view.toScreen(p.x, p.y));
    const cx = (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5;
    const cy = (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5;
    const palmScreen = view.toScreen(cx, cy);

    const pinchPoints = {};
    for (const f of PINCH_FINGERS) {
      pinchPoints[f] = { x: (sp[4].x + sp[TIP[f]].x) / 2, y: (sp[4].y + sp[TIP[f]].y) / 2 };
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of sp) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    const ml = gs[i] && gs[i][0] ? gs[i][0] : null;
    hands[label] = {
      key: label,
      score,
      lm,
      sp,
      palmScreen,
      pinch,
      pinchPoints,
      facing,
      hasWorld,
      scale: {
        palmMm: palmWidth(world) * 1000,
        pinchMm: pinchDistance(world, TIP.index) * 1000,
      },
      mlGesture: ml ? { name: ml.categoryName, score: ml.score } : null,
      bbox: { minX, minY, maxX, maxY },
    };

    // Pinch transitions go to the event log.
    if (pinch.index.active !== tr.lastPinch) {
      tr.lastPinch = pinch.index.active;
      panel.logEvent(`PINCH ${pinch.index.active ? "ON" : "OFF"} index ${Number.isFinite(ratios.index) ? ratios.index.toFixed(2) : "∞"}`);
    }

    // Calibration collects the tightest ratio across every finger while it runs.
    if (calibration.active) {
      for (const f of PINCH_FINGERS) {
        if (Number.isFinite(ratios[f]) && ratios[f] < calibration.minRatio) {
          calibration.minRatio = ratios[f];
          calibration.minFinger = f;
        }
      }
    }

    recorder.push({
      t: Date.now(),
      hand: label,
      score: Number(score.toFixed(3)),
      ratioIndex: Number(ratios.index.toFixed(4)),
      ratios: Object.fromEntries(PINCH_FINGERS.map((f) => [f, Number(ratios[f].toFixed(4))])),
      pinchIndex: pinch.index.active,
      facing: facing.facing,
      facingZ: Number(facing.z.toFixed(3)),
      facingAngle: Number(facing.angleDeg.toFixed(1)),
      gesture: ml ? ml.categoryName : "None",
    });
  }
}

function startCalibration() {
  calibration.active = true;
  calibration.start = performance.now();
  calibration.minRatio = Infinity;
  calibration.minFinger = null;
  panel.logEvent("CALIBRATION started");
}

function stepCalibration(now) {
  if (!calibration.active || now - calibration.start < pinchCfg.calibrationMs) return;
  calibration.active = false;
  if (Number.isFinite(calibration.minRatio)) {
    const { onRatio, offRatio } = calibratePinch(calibration.minRatio);
    pinchCfg.onRatio = onRatio;
    pinchCfg.offRatio = offRatio;
    panel.logEvent(`CALIBRATED on ${onRatio.toFixed(2)} off ${offRatio.toFixed(2)} (${calibration.minFinger} ${calibration.minRatio.toFixed(2)})`);
    panel.showToast("Pinch calibrated");
  } else {
    panel.logEvent("CALIBRATION failed: no hand seen");
    panel.showToast("No hand seen");
  }
}

function toggleRecord() {
  if (recorder.recording) {
    recorder.stop();
    panel.logEvent(`RECORD stopped (${recorder.frames.length} frames)`);
  } else {
    recorder.start();
    panel.logEvent("RECORD started");
  }
}

function exportRecord() {
  recorder.exportJson({
    settings: { ...settings },
    pinchCfg: { ...pinchCfg },
  });
  panel.logEvent(`EXPORTED ${recorder.frames.length} frames`);
}

const actions = { calibrate: startCalibration, toggleRecord, exportRecord };

function bindKeys() {
  window.addEventListener("keydown", (e) => {
    if (e.target && e.target.tagName === "INPUT") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key.toLowerCase()) {
      case "d": settings.debug = !settings.debug; break;
      case "s": settings.smoothing = !settings.smoothing; break;
      case "h": panel.togglePanel(); return;
      case "c": startCalibration(); return;
      case "r": toggleRecord(); return;
      case " ":
        recorder.label = true;
        e.preventDefault();
        return;
      default: return;
    }
    panel.syncSettings();
  });
  window.addEventListener("keyup", (e) => {
    if (e.key === " ") recorder.label = false;
  });
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const cw = window.innerWidth;
  const ch = window.innerHeight;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  canvas.style.width = cw + "px";
  canvas.style.height = ch + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  view.setCanvasSize(cw, ch);
}

function loop(now) {
  requestAnimationFrame(loop);

  fpsCounter.frames++;
  if (now - fpsCounter.start >= CONFIG.ui.fpsWindowMs) {
    fpsCounter.fps = fpsCounter.frames * 1000 / (now - fpsCounter.start);
    fpsCounter.frames = 0;
    fpsCounter.start = now;
  }

  view.updateView(video.videoWidth, video.videoHeight);
  stepCalibration(now);

  const result = tracker.detect();
  if (result) processResult(result, now);

  view.drawFrame(video, hands, { debug: settings.debug, ctx });

  panel.updatePanel({
    model: status.model,
    delegate: status.delegate,
    fps: fpsCounter.fps,
    inferenceMs: tracker.inferenceMs,
    hands,
    pinchCfg,
    calibration: {
      active: calibration.active,
      remainingMs: calibration.active ? pinchCfg.calibrationMs - (now - calibration.start) : 0,
      minRatio: calibration.minRatio,
    },
    recorder: recorder.summary(),
    camera: video.videoWidth ? `${video.videoWidth}×${video.videoHeight}` : "starting…",
  }, now);
}

async function start() {
  panel.init(canvas, settings, actions);
  ctx = panel.getContext();
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);
  bindKeys();
  window.lab = { settings, hands, tracker, tracks, pinchCfg, recorder };

  panel.setOverlay("starting camera…");
  try {
    await tracker.startCamera(video);
  } catch (e) {
    console.error(e);
    const { title, message } = classifyCameraError(e);
    panel.showError(title, message);
    return;
  }
  tracker.attachFrameCallback();

  panel.setOverlay("loading model…");
  try {
    await tracker.loadModel();
    status.delegate = tracker.delegate;
    status.model = "ready";
  } catch (e) {
    console.error(e);
    status.model = "error";
    panel.showError("Model failed to load", (e && e.message) || String(e));
    return;
  }

  panel.setOverlay(null);
  fpsCounter.start = performance.now();
  requestAnimationFrame(loop);
}

start();
