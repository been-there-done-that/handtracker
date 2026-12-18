// Picks the user's right hand out of per-frame detections and keeps following it.
//
// Per-frame handedness from MediaPipe flickers, so a hand is not judged on one frame:
//  - a new hand is locked only after acquireFrames frames with P(right) >= acquireScore;
//  - once locked, it is followed by position (nearest palm centre), and its P(right) is an
//    EMA of the per-frame votes, so a few mislabelled frames do not drop or swap it;
//  - a missed detection keeps the lock for graceMs before giving up.

const PALM = [0, 5, 9, 13, 17];

export function palmCenter(lm) {
  let x = 0, y = 0;
  for (const i of PALM) { x += lm[i].x; y += lm[i].y; }
  return { x: x / PALM.length, y: y / PALM.length };
}

// Wrist to middle-finger MCP, a size measure that barely changes with finger pose.
export function palmSize(lm) {
  return Math.hypot(lm[9].x - lm[0].x, lm[9].y - lm[0].y);
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class RightHandSelector {
  constructor(cfg) {
    this.cfg = cfg;
    this.reset();
  }

  reset() {
    this.track = null;    // { center, size, pRight, lastSeen }
    this.pending = null;  // { center, count } while acquiring
  }

  // dets: [{ lm, label: "Left"|"Right", score }] with labels already in the user's frame.
  // Returns { state: "locked"|"coasting"|"acquiring"|"searching", det, pRight, isNew }.
  update(dets, t) {
    const c = this.cfg;
    const cands = dets.map((d) => ({
      ...d,
      center: palmCenter(d.lm),
      size: palmSize(d.lm),
      pr: d.label === "Right" ? d.score : 1 - d.score,
    }));

    if (this.track) {
      const tr = this.track;
      const radius = Math.max(c.matchRadius * tr.size, c.minMatchRadius);
      let best = null, bestD = Infinity;
      for (const d of cands) {
        const dd = dist(d.center, tr.center);
        if (dd < radius && dd < bestD) { best = d; bestD = dd; }
      }
      if (best) {
        tr.pRight = c.evidenceAlpha * best.pr + (1 - c.evidenceAlpha) * tr.pRight;
        tr.center = best.center;
        tr.size = best.size;
        tr.lastSeen = t;
        if (tr.pRight >= c.dropBelow) {
          return { state: "locked", det: best, pRight: tr.pRight, isNew: false };
        }
        // Consistently voted left: this is not the right hand. Release and re-acquire.
        this.track = null;
      } else if (t - tr.lastSeen < c.graceMs) {
        return { state: "coasting", det: null, pRight: tr.pRight, isNew: false };
      } else {
        this.track = null;
      }
    }

    // Acquire: strongest right-hand candidate, held for acquireFrames frames near one spot.
    let best = null;
    for (const d of cands) {
      if (d.pr >= c.acquireScore && (!best || d.pr > best.pr)) best = d;
    }
    if (!best) {
      this.pending = null;
      return { state: "searching", det: null, pRight: 0, isNew: false };
    }
    const near = this.pending &&
      dist(this.pending.center, best.center) < Math.max(c.matchRadius * best.size, c.minMatchRadius);
    this.pending = { center: best.center, count: near ? this.pending.count + 1 : 1 };
    if (this.pending.count >= c.acquireFrames) {
      this.track = { center: best.center, size: best.size, pRight: best.pr, lastSeen: t };
      this.pending = null;
      return { state: "locked", det: best, pRight: best.pr, isNew: true };
    }
    return { state: "acquiring", det: null, pRight: best.pr, isNew: false };
  }
}
