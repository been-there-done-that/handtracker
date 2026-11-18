// Canvas layout (cover fit + mirror) and drawing for the video, face overlay, hands, and labels.
// Spec section 3 (coordinates) and section 11 (drawing order).

import { FACE_CONFIG } from "./config.js";
import { POSE_EMOJI, TIP, FINGERS } from "../gestures.js";
import {
  FACE_LANDMARKS_TESSELATION, FACE_LANDMARKS_FACE_OVAL, FACE_LANDMARKS_LIPS,
  FACE_LANDMARKS_LEFT_EYE, FACE_LANDMARKS_RIGHT_EYE,
  FACE_LANDMARKS_LEFT_EYEBROW, FACE_LANDMARKS_RIGHT_EYEBROW,
} from "./faceTracker.js";
import { EXPRESSION_EMOJI } from "./faceMetrics.js";

const RAD = Math.PI / 180;

// The 21-point hand skeleton (same connections as MediaPipe's HAND_CONNECTIONS).
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
const FINGER_COLORS = {
  thumb: "#ff6b6b",
  index: "#ffd93d",
  middle: "#6bcb77",
  ring: "#4d96ff",
  pinky: "#c77dff",
};
const DEBUG_INDICES = [1, 10, 152, 33, 133, 362, 263, 468, 473, 234, 454, 13, 14, 61, 291];

let canvas = null;
let ctx = null;
let cw = 0, ch = 0, dpr = 1;
let vw = 1280, vh = 720;
let scale = 1, dw = 1, dh = 1, ox = 0, oy = 0;

export function init(canvasEl) {
  canvas = canvasEl;
  ctx = canvas.getContext("2d");
}

export function getContext() {
  return ctx;
}

// Sizes the canvas (DPR capped) and recomputes the cover transform. Call once per frame.
export function layout(videoW, videoH) {
  const d = Math.min(window.devicePixelRatio || 1, FACE_CONFIG.ui.dprCap);
  const w = window.innerWidth, h = window.innerHeight;
  if (w !== cw || h !== ch || d !== dpr) {
    cw = w;
    ch = h;
    dpr = d;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (videoW && videoH) {
    vw = videoW;
    vh = videoH;
  }
  scale = Math.max(cw / vw, ch / vh);
  dw = vw * scale;
  dh = vh * scale;
  ox = (cw - dw) / 2;
  oy = (ch - dh) / 2;
}

// Canvas size in CSS px.
export function size() {
  return { W: cw, H: ch };
}

// Normalized image point (unmirrored) to screen CSS px, mirrored.
export function toScreen(x, y) {
  return { x: ox + (1 - x) * dw, y: oy + y * dh };
}

// Stage area for playgrounds: the window minus the panel when the panel is visible.
export function stageArea(panelVisible) {
  const w = panelVisible ? cw - FACE_CONFIG.ui.panelWidth : cw;
  return { x: 0, y: 0, w: Math.max(1, w), h: ch };
}

export function drawVideo(video) {
  ctx.save();
  // Mirror: draw the frame with its left edge at the right side of the cover rectangle.
  ctx.translate(ox + dw, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, oy, dw, dh);
  ctx.restore();
  ctx.fillStyle = "rgba(0,0,0,0.15)";
  ctx.fillRect(0, 0, cw, ch);
}

// Connection list of {start, end} points, drawn as one path.
function strokeConnections(list, lm, color, width) {
  ctx.beginPath();
  for (const c of list) {
    const a = toScreen(lm[c.start].x, lm[c.start].y);
    const b = toScreen(lm[c.end].x, lm[c.end].y);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function arrow(from, to, color) {
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - 7 * Math.cos(ang - 0.4), to.y - 7 * Math.sin(ang - 0.4));
  ctx.lineTo(to.x - 7 * Math.cos(ang + 0.4), to.y - 7 * Math.sin(ang + 0.4));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

// Face layers, in spec order: mesh, contours, irises, gaze arrows, head axes.
// lm: smoothed landmarks. m: metrics. s: settings.
export function drawFaceLayers(lm, m, s) {
  if (s.mesh) strokeConnections(FACE_LANDMARKS_TESSELATION, lm, "rgba(255,255,255,0.10)", 0.5);

  if (s.contours) {
    strokeConnections(FACE_LANDMARKS_FACE_OVAL, lm, "rgba(255,255,255,0.5)", 1.5);
    strokeConnections(FACE_LANDMARKS_LEFT_EYE, lm, "#22d3ee", 1.5);
    strokeConnections(FACE_LANDMARKS_RIGHT_EYE, lm, "#22d3ee", 1.5);
    strokeConnections(FACE_LANDMARKS_LEFT_EYEBROW, lm, "#fbbf24", 1.5);
    strokeConnections(FACE_LANDMARKS_RIGHT_EYEBROW, lm, "#fbbf24", 1.5);
    strokeConnections(FACE_LANDMARKS_LIPS, lm, "#f472b6", 1.5);
  }

  const eyes = [m.eyeGeom.L, m.eyeGeom.R];
  const irisR = [m.irises.L.r, m.irises.R.r];
  const gaze = m.gaze;
  eyes.forEach((eye, i) => {
    const c = toScreen(lm[eye.iris].x, lm[eye.iris].y);
    if (s.irises) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(2, irisR[i] * scale), 0, Math.PI * 2);
      ctx.strokeStyle = "#34d399";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    arrow(c, { x: c.x + 40 * gaze.gx, y: c.y + 40 * gaze.gy }, "rgba(255,255,255,0.85)");
  });

  if (s.headAxes) {
    const nose = toScreen(lm[1].x, lm[1].y);
    const yawRad = m.pose.yaw * RAD;
    const pitchRad = m.pose.pitch * RAD;
    ctx.beginPath();
    ctx.moveTo(nose.x, nose.y);
    ctx.lineTo(nose.x + Math.sin(yawRad) * 60, nose.y);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(nose.x, nose.y);
    ctx.lineTo(nose.x, nose.y - Math.sin(pitchRad) * 60);
    ctx.strokeStyle = "#22c55e";
    ctx.stroke();
    // Roll arc: starts at 12 o'clock, sweeps clockwise by the roll angle.
    ctx.beginPath();
    ctx.arc(nose.x, nose.y, 28, -Math.PI / 2, -Math.PI / 2 + m.pose.roll * RAD, m.pose.roll < 0);
    ctx.strokeStyle = "#60a5fa";
    ctx.stroke();
  }
}

// Rounded pill with text, centered on (x, y). Returns nothing.
export function drawPill(text, x, y, opts = {}) {
  const font = opts.font || "13px ui-monospace, monospace";
  ctx.save();
  ctx.font = font;
  const w = ctx.measureText(text).width + 16;
  const h = 22;
  ctx.fillStyle = opts.bg || "rgba(10,12,20,0.65)";
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = opts.color || "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
  ctx.restore();
}

// Face label above the forehead: "😀 HAPPY · ≈52 cm · 👀 CENTER" (🙈 when not attentive).
export function drawFaceLabel(lm, m, attention) {
  const p = toScreen(lm[10].x, lm[10].y);
  const dist = m.distanceCm === null ? "≈ -- cm" : `≈${Math.round(m.distanceCm)} cm`;
  const eye = attention ? "👀" : "🙈";
  const text = `${EXPRESSION_EMOJI[m.expression]} ${m.expression} · ${dist} · ${eye} ${m.gaze.label}`;
  drawPill(text, p.x, p.y - 30);
}

// Hand skeletons, fingertip dots, and pill labels. hands: { Left, Right } (analyzed or null).
// gated: attention gate is hiding hand events, so show the 🙈 on the pill.
export function drawHands(hands, gated) {
  for (const key of ["Left", "Right"]) {
    const h = hands[key];
    if (!h) continue;
    const sp = h.sp;

    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(sp[a].x, sp[a].y);
      ctx.lineTo(sp[b].x, sp[b].y);
    }
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 2;
    ctx.stroke();

    for (const f of FINGERS) {
      const p = sp[TIP[f]];
      ctx.beginPath();
      ctx.fillStyle = FINGER_COLORS[f];
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    const pose = h.stablePose || h.pose;
    const label = `${gated ? "🙈 " : ""}${key} · ${POSE_EMOJI[pose] || "·"} ${pose}`;
    drawPill(label, h.palmScreen.x, h.palmScreen.y - 44);
  }
}

// Debug: indices of key landmarks (section 5).
export function drawDebug(lm) {
  ctx.save();
  ctx.font = "10px ui-monospace, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillStyle = "#fde047";
  for (const i of DEBUG_INDICES) {
    const p = toScreen(lm[i].x, lm[i].y);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillText(String(i), p.x + 3, p.y - 2);
  }
  ctx.restore();
}
