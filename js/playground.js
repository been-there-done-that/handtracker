// Draggable / scalable boxes. Grab with a pinch, scale and rotate with two hands, reset with OPEN_PALM hold.

import { CONFIG } from "./config.js";
import { roundRectPath } from "./ui.js";

const HANDS = ["Left", "Right"];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class Playground {
  // settings: the shared settings object from main.js (reads settings.playground)
  constructor(settings) {
    this.settings = settings;
    this.boxes = [];
    this.grabs = { Left: null, Right: null };   // { box, dx, dy, base }
    this.prevPinch = { Left: false, Right: false };
    this.resetBoxes();
  }

  // Boxes sit at 30/50/70% of the usable width (canvas minus the panel), at mid height.
  // NOTE: the spec says "of the canvas width"; we subtract the panel width so no box hides under it.
  resetBoxes() {
    const cw = window.innerWidth;
    const ch = window.innerHeight;
    const usable = Math.max(200, cw - CONFIG.ui.panelWidth);
    const { boxSize, colors, positions } = CONFIG.playground;
    this.boxes = positions.map((frac, i) => ({
      x: usable * frac,
      y: ch / 2,
      size: boxSize,
      angle: 0,
      scale: 1,
      color: colors[i % colors.length],
      hover: false,
    }));
    this.grabs = { Left: null, Right: null };
  }

  // Topmost (last drawn) box containing the point, skipping boxes held by a hand.
  hitTest(x, y, includeHeld) {
    for (let i = this.boxes.length - 1; i >= 0; i--) {
      const b = this.boxes[i];
      if (!includeHeld && this.isHeld(b)) continue;
      if (this.contains(b, x, y)) return b;
    }
    return null;
  }

  // Point-in-box in the box's rotated, scaled frame.
  contains(b, x, y) {
    const dx = x - b.x, dy = y - b.y;
    const c = Math.cos(b.angle), s = Math.sin(b.angle);
    // inverse of rotate(angle) applied to (dx, dy)
    const lx = (c * dx + s * dy) / b.scale;
    const ly = (-s * dx + c * dy) / b.scale;
    const h = b.size / 2;
    return Math.abs(lx) <= h && Math.abs(ly) <= h;
  }

  isHeld(box) {
    return HANDS.some((k) => this.grabs[k] && this.grabs[k].box === box);
  }

  // hands: { Left, Right } (may be null). two: events.two. events: events emitted this frame.
  // Returns extra events generated here (RESET).
  update(hands, two, events) {
    const extra = [];
    const pg = CONFIG.playground;

    // Reset: stable OPEN_PALM hold on either hand, while the playground is on.
    if (this.settings.playground &&
        events.some((e) => e.type === "HOLD" && e.detail === "OPEN_PALM")) {
      this.resetBoxes();
      this.prevPinch = { Left: false, Right: false };
      extra.push({ time: Date.now(), hand: "Both", type: "RESET", detail: "" });
    }

    if (!this.settings.playground) {
      this.grabs = { Left: null, Right: null };
      for (const b of this.boxes) b.hover = false;
      return extra;
    }

    // Grab / move / drop for each hand.
    for (const key of HANDS) {
      const h = hands[key];
      if (!h) {
        this.grabs[key] = null;
        this.prevPinch[key] = false;
        continue;
      }
      const pinching = h.pinch.index.active;
      const pp = h.pinchPoint;
      if (pinching && !this.prevPinch[key]) {
        const box = this.hitTest(pp.x, pp.y, false);
        this.grabs[key] = box ? { box, dx: box.x - pp.x, dy: box.y - pp.y, base: null } : null;
      } else if (!pinching && this.prevPinch[key]) {
        this.grabs[key] = null;
      }
      this.prevPinch[key] = pinching;

      const g = this.grabs[key];
      if (g && pinching) {
        g.box.x = pp.x + g.dx;
        g.box.y = pp.y + g.dy;
      }
    }

    // Two-hand scale and rotate for boxes that are held while both hands pinch.
    for (const key of HANDS) {
      const g = this.grabs[key];
      if (!g) continue;
      if (two.pinching) {
        // NOTE: the start scale/angle are captured on the first two-hand frame while held.
        if (!g.base) g.base = { scale: g.box.scale, angle: g.box.angle };
        g.box.scale = clamp(g.base.scale * two.zoom, pg.scaleMin, pg.scaleMax);
        // NOTE: two.rotate is degrees (events.js), box.angle is radians (canvas rotate).
        g.box.angle = g.base.angle + two.rotate * Math.PI / 180;
      } else {
        g.base = null;
      }
    }

    // Hover: any box under an index-tip cursor.
    for (const b of this.boxes) b.hover = false;
    for (const key of HANDS) {
      const h = hands[key];
      if (!h || !h.tip) continue;
      const b = this.hitTest(h.tip.x, h.tip.y, true);
      if (b) b.hover = true;
    }

    return extra;
  }

  draw(ctx) {
    if (!this.settings.playground) return;
    const s = CONFIG.playground.boxSize;
    for (const b of this.boxes) {
      const held = this.isHeld(b);
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      ctx.scale(b.scale, b.scale);
      if (b.hover) {
        ctx.shadowColor = b.color;
        ctx.shadowBlur = 24;
      }
      ctx.globalAlpha = CONFIG.playground.alpha;
      ctx.fillStyle = b.color;
      roundRectPath(ctx, -s / 2, -s / 2, s, s, 18);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
      if (held) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3 / b.scale;
        roundRectPath(ctx, -s / 2, -s / 2, s, s, 18);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}
