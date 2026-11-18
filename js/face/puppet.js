// 2D cartoon face in a bottom-left card (spec section 10.1). Driven by the smoothed meters m.ds.

import { FACE_CONFIG } from "./config.js";
import { EXPRESSION_EMOJI } from "./faceMetrics.js";

const RAD = Math.PI / 180;

// Card rectangle in CSS px. Other playgrounds use it to avoid drawing on top of the card.
export function puppetRect(H) {
  const P = FACE_CONFIG.puppet;
  return { x: P.margin, y: H - P.cardH - P.margin, w: P.cardW, h: P.cardH };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// handEmoji: { Left: emoji|null, Right: emoji|null } for the hands that are visible.
export function drawPuppet(ctx, m, opts) {
  const { twoFace, handEmoji, H } = opts;
  const r = puppetRect(H);
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2 + 10;

  // Card
  ctx.save();
  ctx.fillStyle = "rgba(10,12,20,0.7)";
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, 16);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // NOTE: the card sits at the window's left edge (20 px margin), so hand emojis are drawn just inside its sides.
  // Hand emojis float at the card sides: left hand on the left, right hand on the right.
  ctx.save();
  ctx.font = "30px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (handEmoji.Left) ctx.fillText(handEmoji.Left, r.x + 26, r.y + r.h / 2);
  if (handEmoji.Right) ctx.fillText(handEmoji.Right, r.x + r.w - 26, r.y + r.h / 2);
  ctx.restore();

  if (twoFace || !m) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "80px system-ui, sans-serif";
    ctx.fillText(twoFace ? "😵" : "🙈", cx, cy);
    ctx.font = "13px ui-monospace, monospace";
    ctx.fillStyle = "#8b93a7";
    ctx.fillText(twoFace ? "too many faces" : "no face", cx, r.y + r.h - 20);
    ctx.restore();
    return;
  }

  const d = m.ds;
  const yawDx = clamp(d.yaw / 30, -1, 1) * 25;     // features shift with yaw
  const pitchDy = -clamp(d.pitch / 30, -1, 1) * 18; // and with pitch (up = features move up)
  const roll = d.roll;
  const wideScale = 1 + 0.25 * clamp(d.wide, 0, 1);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(roll * RAD);          // the whole face rolls with the head

  // Head
  ctx.beginPath();
  ctx.fillStyle = "#ffd166";
  ctx.strokeStyle = "#1f2937";
  ctx.lineWidth = 4;
  ctx.arc(0, 0, 110, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Cheeks: blush that puffs out sideways.
  const puff = clamp(d.cheekPuff, 0, 1);
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.fillStyle = "rgba(244,114,182,0.55)";
    ctx.arc(s * (58 + puff * 10) + yawDx, 18 + pitchDy, 14 + puff * 12, 0, Math.PI * 2);
    ctx.fill();
  }

  // Eyes: left is the user's left (screen left). Height follows openness, pupils follow gaze.
  for (const s of [-1, 1]) {
    const open = s < 0 ? d.openL : d.openR;
    const ex = s * 38 + yawDx;
    const ey = -22 + pitchDy;
    const rx = 15 * wideScale;
    const ry = 17 * wideScale * Math.max(0.08, clamp(open, 0, 1));
    ctx.beginPath();
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#1f2937";
    ctx.lineWidth = 2;
    ctx.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (open > 0.3) {
      const px = ex + clamp(d.gx, -1, 1) * (rx - 7);
      const py = ey + clamp(d.gy, -1, 1) * (ry - 7) * 0.8;
      ctx.beginPath();
      ctx.fillStyle = "#1f2937";
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Brows: raised by browRaise, inner ends tilted down by browDown (angry look).
  const raise = clamp(d.browRaise, 0, 1) * 18;
  const tilt = clamp(d.browDown, 0, 1) * 20 * RAD;
  ctx.strokeStyle = "#5b3a1e";
  ctx.lineCap = "round";
  ctx.lineWidth = 7;
  for (const s of [-1, 1]) {
    const by = -50 - raise + pitchDy;
    ctx.beginPath();
    ctx.moveTo(s * 56 + yawDx, by);
    ctx.lineTo(s * 14 + yawDx, by + Math.sin(tilt) * 45);
    ctx.stroke();
  }

  // Mouth: width from smile and pucker, opening from jawOpen, corners from smile minus frown.
  const my = 42 + pitchDy;
  const curve = (d.smile - d.frown) * 20;
  const width = 90 * (1 + 0.4 * d.smile - 0.5 * d.pucker);
  if (d.pucker > 0.5) {
    ctx.beginPath();
    ctx.fillStyle = "#b91c1c";
    ctx.strokeStyle = "#1f2937";
    ctx.lineWidth = 3;
    ctx.arc(yawDx, my, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    const openH = clamp(d.jawOpen, 0, 1) * 50;
    const L = -width / 2 + yawDx, R = width / 2 + yawDx;
    ctx.beginPath();
    ctx.moveTo(L, my - curve);
    ctx.quadraticCurveTo(yawDx, my + 2 * curve, R, my - curve);
    if (openH > 1) {
      // Lower lip: back from right corner to left, dropped by the opening height.
      ctx.quadraticCurveTo(yawDx, my + 2 * curve + 2 * openH, L, my - curve);
      ctx.closePath();
      ctx.fillStyle = "#7f1d1d";
      ctx.fill();
    }
    ctx.strokeStyle = "#1f2937";
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.restore();

  // Expression emoji in the card corner
  ctx.save();
  ctx.font = "26px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText(EXPRESSION_EMOJI[m.expression] || "", r.x + r.w - 12, r.y + 10);
  ctx.restore();
}
