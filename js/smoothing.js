// One Euro filter (Casiez, Roussel, Vogel 2012).
// Timestamps are in seconds.

import { CONFIG } from "./config.js";

function alphaFor(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuroFilter {
  constructor(minCutoff = CONFIG.smoothing.minCutoff,
              beta = CONFIG.smoothing.beta,
              dCutoff = CONFIG.smoothing.dCutoff) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }

  reset() {
    this.x = null;        // last filtered value
    this.prevRaw = null;  // last raw value
    this.dx = 0;          // filtered derivative
    this.t = null;        // last timestamp (s)
  }

  filter(value, t) {
    if (this.x === null) {
      this.x = value;
      this.prevRaw = value;
      this.dx = 0;
      this.t = t;
      return value;
    }
    let dt = t - this.t;
    if (!(dt > 0)) dt = 1 / 30;
    this.t = t;

    const dRaw = (value - this.prevRaw) / dt;
    this.prevRaw = value;
    const aD = alphaFor(this.dCutoff, dt);
    this.dx = aD * dRaw + (1 - aD) * this.dx;

    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = alphaFor(cutoff, dt);
    this.x = a * value + (1 - a) * this.x;
    return this.x;
  }
}

// 21 landmarks x 3 axes = 63 filters per hand.
export function createLandmarkFilters() {
  return Array.from({ length: 63 }, () => new OneEuroFilter());
}

// params: { minCutoff, beta, dCutoff } or null to bypass smoothing.
// Returns 21 {x,y,z} points. When bypassed, filters are reset so re-enabling does not jump.
export function smoothLandmarks(filters, pts, t, params) {
  if (!params) {
    for (const f of filters) f.reset();
    return pts.map((p) => ({ x: p.x, y: p.y, z: p.z }));
  }
  const out = new Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const vals = [p.x, p.y, p.z];
    const res = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const f = filters[i * 3 + k];
      f.minCutoff = params.minCutoff;
      f.beta = params.beta;
      f.dCutoff = params.dCutoff;
      res[k] = f.filter(vals[k], t);
    }
    out[i] = { x: res[0], y: res[1], z: res[2] };
  }
  return out;
}
