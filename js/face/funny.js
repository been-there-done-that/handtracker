// Two-faces mode (spec section 6.1): detection state, googly eyes, mustaches, and the banner.

import { FACE_CONFIG } from "./config.js";
import { headPose } from "./faceMetrics.js";

const RAD = Math.PI / 180;

export const TWO_FACE_LINES = [
  "This lab is a one-person show.",
  "Plot twist: there's an impostor among us.",
  "I can only handle one face at a time. I'm a lab, not a crowd.",
  "Please decide who's the main character.",
  "Face #2, kindly step out of frame. 🚪",
];

// Enter after N consecutive frames with 2+ faces; exit after N consecutive frames with fewer.
export class TwoFaceMode {
  constructor() {
    this.active = false;
    this.manyRun = 0;
    this.fewRun = 0;
  }

  // NOTE: exit uses "fewer than 2 faces" (so 0 faces also counts), which is the simplest reading of the spec.
  // faceCount: faces in this camera frame. Returns an array of events (usually empty).
  update(faceCount) {
    const out = [];
    const F = FACE_CONFIG.twoFaces;
    if (faceCount >= 2) {
      this.manyRun++;
      this.fewRun = 0;
    } else {
      this.fewRun++;
      this.manyRun = 0;
    }
    if (!this.active && this.manyRun >= F.enterFrames) {
      this.active = true;
      out.push({ time: Date.now(), source: "Face", type: "TWO_FACES", detail: "🕵️" });
    } else if (this.active && this.fewRun >= F.exitFrames) {
      this.active = false;
      out.push({ time: Date.now(), source: "Face", type: "SOLO_AGAIN", detail: "" });
    }
    return out;
  }
}

// Eye corner indices: A = 33/133, B = 362/263 (the two eyes, in either order).
const EYES = [[33, 133], [362, 263]];
const MOUTH_CORNERS = [61, 291];
const NOSE = 1;
const UPPER_LIP = 13;

export class FunnyMode {
  constructor() {
    this.pupils = [];       // per face index, per eye: { x, y, vx, vy } in screen px
    this.line = TWO_FACE_LINES[0];
    this.lineBucket = -1;
  }

  // faces: [{ landmarks, matrix }]. toScreen(x, y) maps normalized points to screen px.
  draw(ctx, faces, toScreen, now, W, H) {
    faces.slice(0, 2).forEach((face, fi) => {
      if (!this.pupils[fi]) this.pupils[fi] = [null, null];
      const roll = face.matrix ? headPose(face.matrix).roll : 0;
      const lm = face.landmarks;
      const sp = (i) => toScreen(lm[i].x, lm[i].y);
      EYES.forEach(([a, b], ei) => {
        this.drawGoogly(ctx, sp(a), sp(b), fi, ei, now);
      });
      this.drawMustache(ctx, sp(NOSE), sp(UPPER_LIP), sp(MOUTH_CORNERS[0]), sp(MOUTH_CORNERS[1]), roll);
    });
    this.drawBanner(ctx, now, W, H);
  }

  // White eye ball with a spring-driven pupil. The pupil is pulled toward the eye center and
  // gravity pulls it down, so it lags and wobbles when the head moves.
  drawGoogly(ctx, cornerA, cornerB, fi, ei, now) {
    const cx = (cornerA.x + cornerB.x) / 2;
    const cy = (cornerA.y + cornerB.y) / 2;
    const eyeW = Math.hypot(cornerA.x - cornerB.x, cornerA.y - cornerB.y);
    const r = 0.9 * eyeW;
    const pr = 0.4 * r;

    let p = this.pupils[fi][ei];
    if (!p) {
      p = { x: cx, y: cy, vx: 0, vy: 0 };
      this.pupils[fi][ei] = p;
    }
    p.vx += (cx - p.x) * 0.2;
    p.vy += (cy - p.y) * 0.2 + 0.8;      // 0.8 px/frame^2 gravity: pupil sags down
    p.vx *= 0.85;
    p.vy *= 0.85;
    p.x += p.vx;
    p.y += p.vy;

    // Keep the pupil inside the white.
    const maxD = Math.max(0, r - pr);
    const dx = p.x - cx, dy = p.y - cy;
    const d = Math.hypot(dx, dy);
    if (d > maxD && d > 0) {
      p.x = cx + dx * maxD / d;
      p.y = cy + dy * maxD / d;
      p.vx *= 0.5;
      p.vy *= 0.5;
    }

    ctx.beginPath();
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.lineWidth = 2;
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.fillStyle = "#000000";
    ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dark curly mustache between the nose and the upper lip, two mirrored curves.
  drawMustache(ctx, nose, lip, cornerA, cornerB, rollDeg) {
    const mx = (nose.x + lip.x) / 2;
    const my = (nose.y + lip.y) / 2;
    const w = 0.6 * Math.hypot(cornerA.x - cornerB.x, cornerA.y - cornerB.y);
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(rollDeg * RAD);
    ctx.fillStyle = "#2a1a10";
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(s * 0.25 * w, -0.30 * w, s * 0.65 * w, -0.35 * w, s * 0.55 * w, 0.0);
      ctx.bezierCurveTo(s * 0.5 * w, 0.12 * w, s * 0.25 * w, 0.10 * w, 0, 0.05 * w);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  drawBanner(ctx, now, W, H) {
    const bucket = Math.floor(now / FACE_CONFIG.twoFaces.lineEveryMs);
    if (bucket !== this.lineBucket) {
      this.lineBucket = bucket;
      this.line = TWO_FACE_LINES[Math.floor(Math.random() * TWO_FACE_LINES.length)];
    }
    const pulse = 1 + 0.03 * Math.sin(now / 200);
    const bw = Math.min(W * 0.8, 640);
    const bh = 130;
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = "rgba(10,12,20,0.85)";
    ctx.strokeStyle = "rgba(251,191,36,0.7)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 18);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fde68a";
    ctx.font = "700 36px system-ui, sans-serif";
    ctx.fillText("🕵️ Two faces detected!", 0, -22);
    ctx.fillStyle = "#e5e7eb";
    ctx.font = "18px system-ui, sans-serif";
    ctx.fillText(this.line, 0, 26);
    ctx.restore();
  }
}
