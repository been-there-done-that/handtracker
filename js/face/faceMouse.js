// Hands-free "face mouse" playground (spec section 10.2): nose cursor, targets, four click methods.
// Positions are CSS px. Cursor smoothing runs in fraction-of-area units.

import { FACE_CONFIG } from "./config.js";
import { OneEuroFilter } from "../smoothing.js";

const C = FACE_CONFIG.faceMouse;

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
// Does a circle (center c, radius r) touch rectangle rect?
function circleHitsRect(c, r, rect) {
  const nx = clamp(c.x, rect.x, rect.x + rect.w);
  const ny = clamp(c.y, rect.y, rect.y + rect.h);
  return Math.hypot(c.x - nx, c.y - ny) < r;
}
function insideArea(p, area) {
  return p.x >= area.x && p.x <= area.x + area.w && p.y >= area.y && p.y <= area.y + area.h;
}

export class FaceMouse {
  constructor() {
    this.neutral = null;                 // mirrored normalized nose position
    this.filterX = new OneEuroFilter(C.minCutoff, C.beta, 1.0);
    this.filterY = new OneEuroFilter(C.minCutoff, C.beta, 1.0);
    this.cursor = null;                  // CSS px
    this.mouthArmed = true;
    this.targets = [];                   // { x, y, born, hoverSince }
    this.bursts = [];                    // { x, y, t0 }
    this.score = 0;
    this.timeSumMs = 0;
    this.lastClick = "-";
  }

  // Called when the mode is entered or Z is pressed.
  setNeutral(nose) {
    this.neutral = { x: nose.x, y: nose.y };
  }

  enter(nose, area, avoid, now) {
    this.setNeutral(nose);
    this.filterX.reset();
    this.filterY.reset();
    this.cursor = null;
    this.targets = [];
    this.score = 0;
    this.timeSumMs = 0;
    this.lastClick = "-";
    for (let i = 0; i < C.targetCount; i++) this.targets.push(this.spawn(area, avoid, now));
  }

  // Random target position that avoids the panel, other rectangles, and other targets.
  spawn(area, avoid, now) {
    const R = C.targetRadius;
    const pad = R + 12;
    let best = null;
    for (let tries = 0; tries < 80; tries++) {
      const p = {
        x: area.x + pad + Math.random() * Math.max(1, area.w - 2 * pad),
        y: area.y + pad + Math.random() * Math.max(1, area.h - 2 * pad),
      };
      if (avoid.some((r) => circleHitsRect(p, R + 6, r))) continue;
      best = p;
      if (!this.targets.some((t) => dist(t, p) < 2 * R + 20)) break;
    }
    const p = best || { x: area.x + area.w / 2, y: area.y + area.h / 2 };
    return { x: p.x, y: p.y, born: now, hoverSince: null };
  }

  // nose: { x, y } mirrored normalized nose tip, or null when there is no face.
  // events: hand and face events from this frame. jawOpen: raw jaw value (not EMA-smoothed).
  // Returns the CLICK events emitted this frame.
  update(now, input) {
    const { nose, area, avoid, events, jawOpen } = input;
    const out = [];
    if (!nose) {
      this.clearHover();
      return out;
    }
    if (!this.neutral) this.setNeutral(nose);

    // Cursor in fraction-of-area units, centered at 0.5, then smoothed and mapped to px.
    const cN = {
      x: clamp(0.5 + (nose.x - this.neutral.x) * C.gain, 0, 1),
      y: clamp(0.5 + (nose.y - this.neutral.y) * C.gain, 0, 1),
    };
    const t = now / 1000;
    const sx = this.filterX.filter(cN.x, t);
    const sy = this.filterY.filter(cN.y, t);
    this.cursor = { x: area.x + clamp(sx, 0, 1) * area.w, y: area.y + clamp(sy, 0, 1) * area.h };

    // NOTE: targets are kept clear of the panel (the area excludes it) and of the puppet card (avoid list).
  // Targets that left the area (window resize) are respawned.
    this.targets = this.targets.map((tg) => (insideArea(tg, area) ? tg : this.spawn(area, avoid, now)));

    // Hover and dwell
    const R = C.targetRadius;
    for (const tg of this.targets) {
      const hovering = dist(tg, this.cursor) < R;
      if (hovering && tg.hoverSince === null) tg.hoverSince = now;
      if (!hovering) tg.hoverSince = null;
    }

    // Click methods
    if (this.mouthArmed && jawOpen > C.mouthOn) {
      this.mouthArmed = false;
      this.click("mouth", now, avoid, area, out);
    } else if (jawOpen < C.mouthOff) {
      this.mouthArmed = true;
    }
    for (const ev of events) {
      if (ev.type === "LONG_BLINK") this.click("blink", now, avoid, area, out);
      if (ev.type === "PINCH_CLICK") this.click("pinch", now, avoid, area, out);
    }
    const dwell = this.targets.find((tg) => tg.hoverSince !== null && now - tg.hoverSince >= C.dwellMs);
    if (dwell) this.popTarget(dwell, "dwell", now, avoid, area, out);

    this.bursts = this.bursts.filter((b) => now - b.t0 < C.burstMs);
    return out;
  }

  clearHover() {
    for (const tg of this.targets) tg.hoverSince = null;
  }

  // A click by a method other than dwell: pops the target under the cursor, if any.
  click(method, now, avoid, area, out) {
    const tg = this.targets.find((x) => dist(x, this.cursor) < C.targetRadius);
    if (tg) {
      this.popTarget(tg, method, now, avoid, area, out);
    } else {
      this.lastClick = method;
      out.push({ time: Date.now(), source: "Face", type: "CLICK", detail: method });
    }
  }

  popTarget(tg, method, now, avoid, area, out) {
    this.score++;
    this.timeSumMs += now - tg.born;
    this.bursts.push({ x: tg.x, y: tg.y, t0: now });
    this.lastClick = method;
    out.push({ time: Date.now(), source: "Face", type: "CLICK", detail: method });
    const idx = this.targets.indexOf(tg);
    this.targets.splice(idx, 1);
    this.targets.push(this.spawn(area, avoid, now));
  }

  // Draws targets, dwell arc, cursor, bursts and the HUD. Canvas is in CSS px.
  draw(ctx, now, area) {
    const R = C.targetRadius;
    for (const tg of this.targets) {
      const hovering = tg.hoverSince !== null;
      ctx.beginPath();
      ctx.fillStyle = hovering ? "rgba(34,211,238,0.35)" : "rgba(255,255,255,0.10)";
      ctx.strokeStyle = hovering ? "rgba(34,211,238,0.9)" : "rgba(255,255,255,0.5)";
      ctx.lineWidth = 2;
      if (hovering) {
        ctx.shadowColor = "rgba(34,211,238,0.9)";
        ctx.shadowBlur = 18;
      }
      ctx.arc(tg.x, tg.y, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;

      if (hovering && this.cursor) {
        const p = clamp((now - tg.hoverSince) / C.dwellMs, 0, 1);
        ctx.beginPath();
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 4;
        ctx.arc(this.cursor.x, this.cursor.y, 46, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
        ctx.stroke();
      }
    }

    // Burst particles: 12 small circles moving outward and fading over 400 ms.
    for (const b of this.bursts) {
      const p = clamp((now - b.t0) / C.burstMs, 0, 1);
      for (let k = 0; k < C.burstCount; k++) {
        const a = (k / C.burstCount) * Math.PI * 2;
        const d = 10 + 70 * p;
        ctx.beginPath();
        ctx.fillStyle = `rgba(251,191,36,${1 - p})`;
        ctx.arc(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d, 4 * (1 - p) + 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (this.cursor) {
      ctx.beginPath();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.arc(this.cursor.x, this.cursor.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    // HUD, top-left of the stage
    const avg = this.score ? (this.timeSumMs / this.score / 1000).toFixed(1) + " s" : "-";
    const lines = [
      `score ${this.score}`,
      `avg time per target ${avg}`,
      `last click: ${this.lastClick}`,
    ];
    ctx.save();
    ctx.font = "13px ui-monospace, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(10,12,20,0.65)";
    ctx.beginPath();
    ctx.roundRect(area.x + 12, 12, 230, 62, 10);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    lines.forEach((line, i) => ctx.fillText(line, area.x + 22, 22 + i * 18));
    ctx.restore();
  }
}
