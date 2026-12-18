// One Euro filter (Casiez, Roussel, Vogel 2012). Timestamps are in seconds.
// Self-contained copy for the Hand Lab so this lab does not depend on the old page's config.

function alphaFor(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuroFilter {
  constructor({ minCutoff = 1.0, beta = 0.5, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }

  reset() {
    this.x = null;
    this.prevRaw = null;
    this.dx = 0;
    this.t = null;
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
