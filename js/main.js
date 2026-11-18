// Wires everything together and owns the requestAnimationFrame loop (section 10).

import { CONFIG } from "./config.js";
import { Tracker, classifyCameraError } from "./tracker.js";
import { createLandmarkFilters, smoothLandmarks } from "./smoothing.js";
import { analyzeHand, createHandState } from "./gestures.js";
import { EventEngine } from "./events.js";
import { Playground } from "./playground.js";
import * as ui from "./ui.js";

// Shared settings. Smoothing sliders are seeded from CONFIG.smoothing.
const settings = {
  ...CONFIG.settings,
  minCutoff: CONFIG.smoothing.minCutoff,
  beta: CONFIG.smoothing.beta,
};

const video = document.getElementById("cam");
const canvas = document.getElementById("stage");

const tracker = new Tracker();
const events = new EventEngine();
const playground = new Playground(settings);

// Per-hand tracking state, keyed by corrected label. null when the hand is not visible.
const tracks = { Left: null, Right: null };
const hands = { Left: null, Right: null };

const status = { model: "loading…", delegate: null };
const fpsCounter = { frames: 0, start: 0, fps: 0 };

// Turns the recognizer result into hands: handedness fix, dedupe, smoothing, geometry.
function processResult(result, now) {
  const t = now / 1000;
  const lms = result.landmarks;
  const worlds = result.worldLandmarks;
  const hd = result.handedness;
  const gs = result.gestures;

  // Choose one detection per label (higher score wins).
  const best = {};
  for (let i = 0; i < lms.length; i++) {
    const cat = hd[i] && hd[i][0];
    if (!cat) continue;
    // The input is unmirrored, so MediaPipe's labels are swapped relative to the user's hands.
    let label = cat.categoryName;
    if (settings.swapHandedness) label = label === "Left" ? "Right" : "Left";
    if (!best[label] || cat.score > best[label].score) best[label] = { i, score: cat.score };
  }

  for (const key of ["Left", "Right"]) {
    hands[key] = null;
    if (!best[key]) tracks[key] = null;   // hand gone: reset filters and state
  }

  const vw = video.videoWidth || CONFIG.camera.width;
  const vh = video.videoHeight || CONFIG.camera.height;
  const smoothParams = settings.smoothing
    ? { minCutoff: settings.minCutoff, beta: settings.beta, dCutoff: CONFIG.smoothing.dCutoff }
    : null;

  for (const label of Object.keys(best)) {
    const { i, score } = best[label];
    if (!tracks[label]) {
      tracks[label] = { filters: createLandmarkFilters(), state: createHandState() };
    }
    const tr = tracks[label];
    const smoothed = smoothLandmarks(tr.filters, lms[i], t, smoothParams);
    hands[label] = analyzeHand({
      key: label,
      score,
      lm: smoothed,
      world: worlds[i],
      mlGesture: gs[i] && gs[i][0] ? gs[i][0] : null,
      flipPalm: settings.flipPalm,
      vw,
      vh,
      toScreen: ui.toScreen,
    }, tr.state, t);
  }
}

function bindKeys() {
  window.addEventListener("keydown", (e) => {
    if (e.target && e.target.tagName === "INPUT") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key.toLowerCase()) {
      case "p": settings.playground = !settings.playground; break;
      case "d": settings.debug = !settings.debug; break;
      case "s": settings.smoothing = !settings.smoothing; break;
      case "h": ui.togglePanel(); return;
      default: return;
    }
    ui.syncSettings();
  });
}

function loop(now) {
  requestAnimationFrame(loop);

  // Render FPS, averaged over a 1 s window.
  fpsCounter.frames++;
  if (now - fpsCounter.start >= CONFIG.ui.fpsWindowMs) {
    fpsCounter.fps = fpsCounter.frames * 1000 / (now - fpsCounter.start);
    fpsCounter.frames = 0;
    fpsCounter.start = now;
  }

  ui.updateView(video.videoWidth, video.videoHeight);

  // NOTE: process/events/playground run only when the camera delivered a new frame, so debounce
  // counts and velocities are per camera frame. Otherwise the last hands are redrawn unchanged.
  const result = tracker.detect();
  if (result) {
    processResult(result, now);
    const aspect = (video.videoWidth || CONFIG.camera.width) / (video.videoHeight || CONFIG.camera.height);
    const emitted = events.update(hands, now, aspect);
    const extra = playground.update(hands, events.two, emitted);
    const all = emitted.concat(extra);
    if (all.length) {
      ui.addEvents(all);
      ui.showToast(all[all.length - 1]);
    }
  }

  ui.drawFrame(video, hands, events.two, {
    debug: settings.debug,
    afterSkeleton: (c) => playground.draw(c),
  });

  ui.updatePanel({
    model: status.model,
    delegate: status.delegate,
    fps: fpsCounter.fps,
    inferenceMs: tracker.inferenceMs,
    hands,
    twoHand: events.two,
  }, now);
}

async function start() {
  ui.init(canvas, settings);
  bindKeys();
  window.lab = { settings, hands, events, tracker, tracks };

  ui.setOverlay("starting camera…");
  try {
    await tracker.startCamera(video);
  } catch (e) {
    console.error(e);
    const { title, message } = classifyCameraError(e);
    ui.showError(title, message);
    return;
  }

  ui.setOverlay("loading model…");
  try {
    await tracker.loadModel();
    status.delegate = tracker.delegate;
    status.model = "ready";
  } catch (e) {
    console.error(e);
    status.model = "error";
    ui.showError("Model failed to load", (e && e.message) || String(e));
    return;
  }

  ui.setOverlay(null);
  fpsCounter.start = performance.now();
  requestAnimationFrame(loop);
}

start();
