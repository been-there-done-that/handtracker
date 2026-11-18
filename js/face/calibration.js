// 9-dot gaze calibration: state machine, ridge regression, persistence, and overlay drawing.
// The math and the state machine are pure (no DOM), so they can run under node.

import { FACE_CONFIG } from "./config.js";
import { OneEuroFilter } from "../smoothing.js";

// Dots in screen order, row by row. Coordinates are fractions of the full window.
export const DOTS = [
  [0.1, 0.1], [0.5, 0.1], [0.9, 0.1],
  [0.1, 0.5], [0.5, 0.5], [0.9, 0.5],
  [0.1, 0.9], [0.5, 0.9], [0.9, 0.9],
];

// Solves A x = b by Gaussian elimination with partial pivoting. A is n x n (copied, not modified).
export function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const p = M[col][col];
    if (Math.abs(p) < 1e-12) throw new Error("singular matrix in calibration fit");
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col] / p;
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// Ridge regression: solves (F^T F + lambda I) w = F^T y. F is an array of feature rows.
export function fitRidge(F, y, lambda) {
  const n = F[0].length;
  const A = Array.from({ length: n }, () => new Array(n).fill(0));
  const b = new Array(n).fill(0);
  for (let k = 0; k < F.length; k++) {
    const f = F[k];
    for (let i = 0; i < n; i++) {
      b[i] += f[i] * y[k];
      for (let j = 0; j < n; j++) A[i][j] += f[i] * f[j];
    }
  }
  for (let i = 0; i < n; i++) A[i][i] += lambda;
  return solveLinear(A, b);
}

// Feature vector used by the regression: [gx, gy, yaw/30, pitch/30, 1].
export function features(gx, gy, yaw, pitch) {
  return [gx, gy, yaw / 30, pitch / 30, 1];
}

export function predict(w, f) {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i] * f[i];
  return s;
}

// Name of the 3x3 region containing normalized point (x, y), e.g. "top-left" or "center".
export function regionName(x, y) {
  const col = x < 1 / 3 ? "left" : x < 2 / 3 ? "center" : "right";
  const row = y < 1 / 3 ? "top" : y < 2 / 3 ? "middle" : "bottom";
  if (row === "middle" && col === "center") return "center";
  return row === "middle" ? `middle-${col}` : `${row}-${col}`;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export class GazeCalibration {
  constructor() {
    this.wx = null;
    this.wy = null;
    this.active = false;
    this.dotIndex = 0;
    this.dotStart = 0;
    this.phase = "idle";        // grow | settle | collect | idle
    this.samples = [];          // { f, tx, ty }
    this.lostSince = null;
    this.message = "";
    this.cursorX = new OneEuroFilter(FACE_CONFIG.calibration.cursorMinCutoff, FACE_CONFIG.calibration.cursorBeta, 1.0);
    this.cursorY = new OneEuroFilter(FACE_CONFIG.calibration.cursorMinCutoff, FACE_CONFIG.calibration.cursorBeta, 1.0);
    this.load();
  }

  get calibrated() {
    return this.wx !== null && this.wy !== null;
  }

  load() {
    try {
      const raw = globalThis.localStorage && localStorage.getItem(FACE_CONFIG.calibration.storageKey);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (Array.isArray(o.wx) && Array.isArray(o.wy) && o.wx.length === 5 && o.wy.length === 5) {
        this.wx = o.wx;
        this.wy = o.wy;
      }
    } catch (e) {
      console.warn("could not load gaze calibration", e);
    }
  }

  save() {
    try {
      if (globalThis.localStorage) {
        localStorage.setItem(FACE_CONFIG.calibration.storageKey, JSON.stringify({ wx: this.wx, wy: this.wy }));
      }
    } catch (e) {
      console.warn("could not save gaze calibration", e);
    }
  }

  clear() {
    this.wx = null;
    this.wy = null;
    try {
      if (globalThis.localStorage) localStorage.removeItem(FACE_CONFIG.calibration.storageKey);
    } catch (e) {
      console.warn("could not clear gaze calibration", e);
    }
  }

  start(now) {
    this.active = true;
    this.dotIndex = 0;
    this.dotStart = now;
    this.phase = "grow";
    this.samples = [];
    this.lostSince = null;
    this.message = "";
  }

  cancel(message) {
    this.active = false;
    this.phase = "idle";
    this.message = message || "calibration cancelled";
  }

  // Progress 0..1 across all dots, for the overlay.
  progress() {
    return (this.dotIndex + (this.phase === "collect" ? 0.5 : 0)) / DOTS.length;
  }

  // Advances the state machine. sample: { gx, gy, yaw, pitch } (unclamped gx/gy) or null when the
  // face is missing or there are two faces.
  update(now, sample) {
    if (!this.active) return;
    const C = FACE_CONFIG.calibration;

    if (!sample) {
      if (this.lostSince === null) this.lostSince = now;
      if (now - this.lostSince > C.lostAbortMs) {
        this.cancel("face lost during calibration: try again");
      }
      return;
    }
    this.lostSince = null;

    const total = C.growMs + C.settleMs + C.sampleMs;
    let t = now - this.dotStart;
    if (t >= total) {
      this.dotIndex++;
      this.dotStart = now;
      if (this.dotIndex >= DOTS.length) {
        this.finish();
        return;
      }
      t = 0;
    }

    if (t < C.growMs) this.phase = "grow";
    else if (t < C.growMs + C.settleMs) this.phase = "settle";
    else {
      this.phase = "collect";
      const [tx, ty] = DOTS[this.dotIndex];
      this.samples.push({ f: features(sample.gx, sample.gy, sample.yaw, sample.pitch), tx, ty });
    }
  }

  // Fits both regressions from the collected samples and saves them.
  finish() {
    this.active = false;
    this.phase = "idle";
    if (this.samples.length < 5) {
      this.message = "not enough samples: try again";
      return;
    }
    const F = this.samples.map((s) => s.f);
    const yx = this.samples.map((s) => s.tx);
    const yy = this.samples.map((s) => s.ty);
    const lambda = FACE_CONFIG.calibration.lambda;
    this.wx = fitRidge(F, yx, lambda);
    this.wy = fitRidge(F, yy, lambda);
    this.save();
    this.message = "calibrated";
  }

  // Screen point (normalized 0..1) for the current sample, smoothed. null when not calibrated.
  gazePoint(sample, now) {
    if (!this.calibrated || !sample) return null;
    const f = features(sample.gx, sample.gy, sample.yaw, sample.pitch);
    const t = now / 1000;
    const x = this.cursorX.filter(clamp01(predict(this.wx, f)), t);
    const y = this.cursorY.filter(clamp01(predict(this.wy, f)), t);
    return { x: clamp01(x), y: clamp01(y) };
  }

  resetCursor() {
    this.cursorX.reset();
    this.cursorY.reset();
  }
}

// Full-screen dark overlay with the instruction and the current dot.
export function drawCalibrationOverlay(ctx, calib, now, W, H) {
  const C = FACE_CONFIG.calibration;
  ctx.fillStyle = "rgba(5,7,12,0.9)";
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "#e5e7eb";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = "600 20px system-ui, sans-serif";
  ctx.fillText("Keep your head still and follow the dot with your eyes", W / 2, 24);
  ctx.font = "13px ui-monospace, monospace";
  ctx.fillStyle = "#8b93a7";
  ctx.fillText(`dot ${Math.min(calib.dotIndex + 1, 9)} / 9 · Esc to cancel`, W / 2, 56);

  if (!calib.active) return;
  const [dx, dy] = DOTS[calib.dotIndex];
  const x = dx * W, y = dy * H;
  const t = now - calib.dotStart;
  const grow = Math.min(1, t / C.growMs);
  const r = 14 * grow;
  ctx.beginPath();
  ctx.fillStyle = calib.phase === "collect" ? "#34d399" : "#ffffff";
  ctx.arc(x, y, Math.max(r, 0.5), 0, Math.PI * 2);
  ctx.fill();
  if (calib.phase === "collect") {
    const frac = Math.min(1, (t - C.growMs - C.settleMs) / C.sampleMs);
    ctx.beginPath();
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 3;
    ctx.arc(x, y, 26, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.stroke();
  }
}

// Soft gaze cursor and a faint highlight of the 3x3 region it falls in.
export function drawGazeCursor(ctx, pt, W, H) {
  const col = Math.min(2, Math.floor(pt.x * 3));
  const row = Math.min(2, Math.floor(pt.y * 3));
  ctx.fillStyle = "rgba(255,255,255,0.05)";
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.lineWidth = 1;
  ctx.fillRect(col * W / 3, row * H / 3, W / 3, H / 3);
  ctx.strokeRect(col * W / 3, row * H / 3, W / 3, H / 3);

  const r = FACE_CONFIG.calibration.cursorRadiusPx;
  const x = pt.x * W, y = pt.y * H;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}
