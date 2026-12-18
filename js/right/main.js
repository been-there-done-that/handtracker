// Right-hand-only tracker: camera -> mirrored frame -> HandLandmarker -> right-hand lock
// -> One Euro smoothing -> draw.

import { FilesetResolver, HandLandmarker } from
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/vision_bundle.mjs";
import { classifyCameraError } from "../tracker.js";
import { OneEuroFilter } from "../smoothing.js";
import { RCONFIG } from "./config.js";
import { RightHandSelector } from "./selector.js";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
const TIPS = [4, 8, 12, 16, 20];

const video = document.getElementById("cam");
const stage = document.getElementById("stage");
const ctx = stage.getContext("2d");
const hud = document.getElementById("hud");
const overlay = document.getElementById("overlay");

// Mirrored copy of the camera frame: fed to the model and drawn on screen, so landmarks,
// handedness and the picture all share one coordinate frame.
const mirror = document.createElement("canvas");
const mctx = mirror.getContext("2d", { willReadFrequently: false });

const settings = {
  smoothing: RCONFIG.smoothing.enabled,
  swap: RCONFIG.swapHandedness,
  showRaw: false,
};

const selector = new RightHandSelector(RCONFIG.selector);
let filters = makeFilters();
let landmarker = null;
let delegate = null;
let lastVideoTime = -1;
let inferenceMs = 0;

// What is drawn: last smoothed right hand (normalized coords), plus status.
const view = { pts: null, raw: null, state: "searching", pRight: 0, score: 0, others: [] };
const fps = { frames: 0, start: 0, value: 0 };

function makeFilters() {
  const { minCutoff, beta, dCutoff } = RCONFIG.smoothing;
  return Array.from({ length: 63 }, () => new OneEuroFilter(minCutoff, beta, dCutoff));
}

function resetFilters() {
  for (const f of filters) f.reset();
}

// Smooth in pixel units so the filter's beta does not depend on frame size.
function smooth(lm, t) {
  const w = mirror.width, h = mirror.height;
  return lm.map((p, i) => {
    if (!settings.smoothing) return { x: p.x, y: p.y, z: p.z };
    const x = filters[i * 3].filter(p.x * w, t) / w;
    const y = filters[i * 3 + 1].filter(p.y * h, t) / h;
    const z = filters[i * 3 + 2].filter(p.z * w, t) / w;
    return { x, y, z };
  });
}

function detect(now) {
  if (!landmarker || video.readyState < 2) return;
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;

  const w = video.videoWidth, h = video.videoHeight;
  if (mirror.width !== w || mirror.height !== h) {
    mirror.width = w;
    mirror.height = h;
  }
  mctx.setTransform(-1, 0, 0, 1, w, 0);
  mctx.drawImage(video, 0, 0, w, h);

  const t0 = performance.now();
  const res = landmarker.detectForVideo(mirror, t0);
  inferenceMs = performance.now() - t0;

  const hd = res.handedness || res.handednesses || [];
  const dets = (res.landmarks || []).map((lm, i) => {
    const cat = (hd[i] && hd[i][0]) || { categoryName: "Left", score: 0.5 };
    let label = cat.categoryName;
    if (settings.swap) label = label === "Left" ? "Right" : "Left";
    return { lm, label, score: cat.score };
  });

  const out = selector.update(dets, now);
  view.state = out.state;
  view.pRight = out.pRight;
  view.others = dets.filter((d) => !(out.det && d.lm === out.det.lm)).map((d) => d.lm);

  if (out.det) {
    if (out.isNew) resetFilters();
    view.raw = out.det.lm;
    view.pts = smooth(out.det.lm, now / 1000);
    view.score = out.det.score;
  } else if (out.state !== "coasting") {
    // Hand gone (not just a missed frame): forget it so re-entry does not slide in.
    resetFilters();
    view.pts = null;
    view.raw = null;
  }
}

// Cover-fit the mirrored frame into the window; returns normalized -> screen mapping.
function layout() {
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.round(window.innerWidth * dpr), ch = Math.round(window.innerHeight * dpr);
  if (stage.width !== cw || stage.height !== ch) {
    stage.width = cw;
    stage.height = ch;
  }
  const vw = mirror.width || RCONFIG.camera.width, vh = mirror.height || RCONFIG.camera.height;
  const s = Math.max(cw / vw, ch / vh);
  const dw = vw * s, dh = vh * s;
  return { dpr, ox: (cw - dw) / 2, oy: (ch - dh) / 2, dw, dh };
}

function drawHand(pts, L, { color, alpha, width, dots }) {
  const P = pts.map((p) => [L.ox + p.x * L.dw, L.oy + p.y * L.dh]);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width * L.dpr;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [a, b] of CONNECTIONS) {
    ctx.moveTo(P[a][0], P[a][1]);
    ctx.lineTo(P[b][0], P[b][1]);
  }
  ctx.stroke();
  if (dots) {
    for (let i = 0; i < P.length; i++) {
      const r = (TIPS.includes(i) ? 6 : 4) * L.dpr;
      ctx.fillStyle = TIPS.includes(i) ? "#fde047" : "#ffffff";
      ctx.beginPath();
      ctx.arc(P[i][0], P[i][1], r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  return P;
}

function render() {
  const L = layout();
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, stage.width, stage.height);
  if (mirror.width) ctx.drawImage(mirror, L.ox, L.oy, L.dw, L.dh);

  // Other hands (e.g. the left) in grey, so it is visible that they are being ignored.
  for (const lm of view.others) drawHand(lm, L, { color: "#6b7280", alpha: 0.5, width: 2, dots: false });

  if (settings.showRaw && view.raw) drawHand(view.raw, L, { color: "#f87171", alpha: 0.7, width: 1.5, dots: false });

  if (view.pts) {
    const coasting = view.state === "coasting";
    const P = drawHand(view.pts, L, { color: "#22d3ee", alpha: coasting ? 0.4 : 1, width: 3, dots: true });
    // Index fingertip cursor.
    const [x, y] = P[8];
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 2 * L.dpr;
    ctx.beginPath();
    ctx.arc(x, y, 14 * L.dpr, 0, Math.PI * 2);
    ctx.stroke();
  }
}

let hudAt = 0;
function updateHud(now) {
  if (now - hudAt < 100) return;
  hudAt = now;
  const tip = view.pts && view.pts[8];
  const stateColor = { locked: "#34d399", coasting: "#fbbf24", acquiring: "#60a5fa", searching: "#9ca3af" }[view.state];
  hud.innerHTML = `
    <div class="row"><span>Right hand</span><b style="color:${stateColor}">${view.state}</b></div>
    <div class="row"><span>P(right) avg</span><b>${view.pRight.toFixed(2)}</b></div>
    <div class="row"><span>frame score</span><b>${view.pts ? view.score.toFixed(2) : "–"}</b></div>
    <div class="row"><span>index tip</span><b>${tip ? `${tip.x.toFixed(3)}, ${tip.y.toFixed(3)}` : "–"}</b></div>
    <div class="row"><span>ignored hands</span><b>${view.others.length}</b></div>
    <hr>
    <div class="row"><span>fps / infer</span><b>${fps.value.toFixed(0)} / ${inferenceMs.toFixed(1)} ms</b></div>
    <div class="row"><span>delegate</span><b>${delegate || "…"}</b></div>
    <div class="row"><span>smoothing [S]</span><b>${settings.smoothing ? "on" : "off"}</b></div>
    <div class="row"><span>raw overlay [D]</span><b>${settings.showRaw ? "on" : "off"}</b></div>
    <div class="row"><span>swap labels [X]</span><b>${settings.swap ? "on" : "off"}</b></div>`;
}

function loop(now) {
  requestAnimationFrame(loop);
  fps.frames++;
  if (now - fps.start >= 1000) {
    fps.value = fps.frames * 1000 / (now - fps.start);
    fps.frames = 0;
    fps.start = now;
  }
  detect(now);
  render();
  updateHud(now);
}

function bindKeys() {
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key.toLowerCase()) {
      case "s": settings.smoothing = !settings.smoothing; resetFilters(); break;
      case "d": settings.showRaw = !settings.showRaw; break;
      case "x": settings.swap = !settings.swap; selector.reset(); resetFilters(); break;
      default: return;
    }
    hudAt = 0;
  });
}

function showError(title, message) {
  overlay.hidden = false;
  overlay.classList.add("error");
  overlay.querySelector(".overlay-box").innerHTML = `<h2></h2><p></p>`;
  overlay.querySelector("h2").textContent = title;
  overlay.querySelector("p").textContent = message;
}

function setOverlay(text) {
  overlay.hidden = !text;
  if (text) overlay.querySelector(".overlay-box").textContent = text;
}

async function start() {
  bindKeys();
  setOverlay("starting camera…");
  try {
    const { width, height, frameRate } = RCONFIG.camera;
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: frameRate } },
      audio: false,
    });
    await new Promise((r) => (video.readyState >= 1 ? r() : (video.onloadedmetadata = r)));
    await video.play().catch((e) => console.warn("video.play() rejected", e));
  } catch (e) {
    console.error(e);
    const { title, message } = classifyCameraError(e);
    showError(title, message);
    return;
  }

  setOverlay("loading hand model…");
  try {
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    const opts = (d) => ({
      baseOptions: { modelAssetPath: MODEL_URL, delegate: d },
      runningMode: "VIDEO",
      ...RCONFIG.detection,
    });
    try {
      landmarker = await HandLandmarker.createFromOptions(fileset, opts("GPU"));
      delegate = "GPU";
    } catch (e) {
      console.warn("GPU delegate failed, retrying on CPU", e);
      landmarker = await HandLandmarker.createFromOptions(fileset, opts("CPU"));
      delegate = "CPU";
    }
  } catch (e) {
    console.error(e);
    showError("Model failed to load", (e && e.message) || String(e));
    return;
  }

  setOverlay(null);
  window.rightLab = { settings, selector, view, RCONFIG };
  fps.start = performance.now();
  requestAnimationFrame(loop);
}

start();
