// Canvas drawing for the Hand Lab: mirrored video, skeleton, pinch rings,
// palm-facing indicator and (debug) landmark indices.

import { PINCH_FINGERS, TIP } from "./pinch.js";

const view = { vw: 1280, vh: 720, cw: 1, ch: 1, scale: 1, dw: 1, dh: 1, ox: 0, oy: 0 };

function recomputeView() {
  const scale = Math.max(view.cw / view.vw, view.ch / view.vh);
  view.scale = scale;
  view.dw = view.vw * scale;
  view.dh = view.vh * scale;
  view.ox = (view.cw - view.dw) / 2;
  view.oy = (view.ch - view.dh) / 2;
}

export function setCanvasSize(cw, ch) {
  view.cw = cw;
  view.ch = ch;
  recomputeView();
}

export function updateView(vw, vh) {
  if (vw > 0 && vh > 0) {
    view.vw = vw;
    view.vh = vh;
  }
  recomputeView();
}

// x, y: normalized image coords (unmirrored). Returns canvas CSS pixels.
export function toScreen(x, y) {
  return { x: view.ox + (1 - x) * view.dw, y: view.oy + y * view.dh };
}

const FINGER_COLORS = {
  thumb: "#ff6b6b",
  index: "#ffd93d",
  middle: "#6bcb77",
  ring: "#4d96ff",
  pinky: "#c77dff",
};

const BONES = {
  thumb: [[0, 1], [1, 2], [2, 3], [3, 4]],
  index: [[0, 5], [5, 6], [6, 7], [7, 8]],
  middle: [[0, 9], [9, 10], [10, 11], [11, 12]],
  ring: [[0, 13], [13, 14], [14, 15], [15, 16]],
  pinky: [[0, 17], [17, 18], [18, 19], [19, 20]],
};
const PALM_BONES = [[5, 9], [9, 13], [13, 17]];
const FINGERS = ["thumb", "index", "middle", "ring", "pinky"];

const HAND_ACCENT = { Right: "#22d3ee", Left: "#e879f9" };

function drawSkeleton(c, hand) {
  const sp = hand.sp;
  c.lineWidth = 3;
  c.lineCap = "round";
  for (const f of FINGERS) {
    c.strokeStyle = FINGER_COLORS[f];
    c.beginPath();
    for (const [a, b] of BONES[f]) {
      c.moveTo(sp[a].x, sp[a].y);
      c.lineTo(sp[b].x, sp[b].y);
    }
    c.stroke();
  }
  c.strokeStyle = "rgba(255,255,255,0.5)";
  c.beginPath();
  for (const [a, b] of PALM_BONES) {
    c.moveTo(sp[a].x, sp[a].y);
    c.lineTo(sp[b].x, sp[b].y);
  }
  c.stroke();

  c.fillStyle = "#ffffff";
  for (let i = 0; i < 21; i++) {
    c.beginPath();
    c.arc(sp[i].x, sp[i].y, 2.5, 0, Math.PI * 2);
    c.fill();
  }
}

// Circle at the palm center: filled = palm, ring = back, half = edge.
function drawFacing(c, hand) {
  const p = hand.palmScreen;
  const r = 16;
  const color = HAND_ACCENT[hand.key] || "#22d3ee";
  c.lineWidth = 2.5;
  c.strokeStyle = color;
  c.beginPath();
  c.arc(p.x, p.y, r, 0, Math.PI * 2);
  c.stroke();

  if (hand.facing.facing === "palm") {
    c.fillStyle = color;
    c.globalAlpha = 0.55;
    c.fill();
    c.globalAlpha = 1;
  } else if (hand.facing.facing === "edge") {
    c.fillStyle = color;
    c.globalAlpha = 0.55;
    c.beginPath();
    c.arc(p.x, p.y, r, -Math.PI / 2, Math.PI / 2);
    c.fill();
    c.globalAlpha = 1;
  }

  const text = `${hand.facing.facing.toUpperCase()} ${Math.round(hand.facing.angleDeg)}°`;
  c.font = "600 11px ui-monospace, monospace";
  const w = c.measureText(text).width;
  c.fillStyle = "rgba(10,12,20,0.65)";
  c.fillRect(p.x - w / 2 - 5, p.y + r + 5, w + 10, 17);
  c.fillStyle = "#fff";
  c.textBaseline = "middle";
  c.fillText(text, p.x - w / 2, p.y + r + 14);
}

function drawPinchRings(c, hand) {
  for (const f of PINCH_FINGERS) {
    const p = hand.pinch[f];
    const pt = hand.pinchPoints[f];
    const isIndex = f === "index";
    const r = (isIndex ? 26 : 18) - (isIndex ? 14 : 10) * p.strength;
    if (p.active) {
      const g = c.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r * 2);
      g.addColorStop(0, "rgba(34,211,238,0.9)");
      g.addColorStop(1, "rgba(34,211,238,0)");
      c.fillStyle = g;
      c.beginPath();
      c.arc(pt.x, pt.y, r * 2, 0, Math.PI * 2);
      c.fill();
    }
    c.strokeStyle = p.active ? "#ffffff" : "rgba(255,255,255,0.25)";
    c.lineWidth = p.active ? 2.5 : 1.5;
    c.beginPath();
    c.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    c.stroke();

    // Live ratio next to the ring, so a pinch that never registers is visible.
    const txt = `${f[0].toUpperCase()} ${Number.isFinite(p.ratio) ? p.ratio.toFixed(2) : "∞"}`;
    c.font = "600 10px ui-monospace, monospace";
    c.textAlign = "center";
    c.fillStyle = p.active ? "#22d3ee" : "rgba(255,255,255,0.55)";
    c.fillText(txt, pt.x, pt.y - r - 4);
    c.textAlign = "start";
  }
}

function drawLabel(c, hand) {
  const pinch = hand.pinch.index.active ? "PINCH" : "open";
  const text = `${hand.key} · ${hand.facing.facing} · ${pinch}`;
  c.font = "600 13px system-ui, sans-serif";
  const padX = 8, boxH = 24;
  const w = c.measureText(text).width + padX * 2;
  let x = hand.palmScreen.x - w / 2;
  let y = hand.bbox.minY - boxH - 10;
  x = Math.min(Math.max(x, 4), view.cw - w - 4);
  y = Math.max(4, y);
  c.fillStyle = "rgba(10,12,20,0.65)";
  c.beginPath();
  c.roundRect ? c.roundRect(x, y, w, boxH, 12) : c.rect(x, y, w, boxH);
  c.fill();
  c.fillStyle = "#ffffff";
  c.textBaseline = "middle";
  c.fillText(text, x + padX, y + boxH / 2);
}

function drawDebug(c, hand) {
  c.font = "11px ui-monospace, monospace";
  c.fillStyle = "#fde047";
  c.textBaseline = "alphabetic";
  for (let i = 0; i < 21; i++) {
    c.fillText(String(i), hand.sp[i].x + 5, hand.sp[i].y - 4);
  }
}

// hands: { Left, Right } (may be null).
export function drawFrame(video, hands, opts = {}) {
  const c = opts.ctx;
  const cw = view.cw, ch = view.ch;

  c.fillStyle = "#000000";
  c.fillRect(0, 0, cw, ch);
  if (video && video.videoWidth > 0) {
    c.save();
    c.translate(view.ox + view.dw, view.oy);
    c.scale(-1, 1);
    c.drawImage(video, 0, 0, view.dw, view.dh);
    c.restore();
  }

  c.fillStyle = "rgba(0,0,0,0.15)";
  c.fillRect(0, 0, cw, ch);

  const present = ["Left", "Right"].map((k) => hands[k]).filter(Boolean);
  for (const hand of present) drawSkeleton(c, hand);
  for (const hand of present) drawPinchRings(c, hand);
  for (const hand of present) drawFacing(c, hand);
  for (const hand of present) drawLabel(c, hand);
  if (opts.debug) for (const hand of present) drawDebug(c, hand);
}
