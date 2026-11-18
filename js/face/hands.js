// Hand processing for the Face Lab. process() is a copy of processResult() in js/main.js
// (handedness fix, dedupe, smoothing, analyzeHand). The hand lab's files are not modified.

import { CONFIG } from "../config.js";
import { analyzeHand, createHandState } from "../gestures.js";
import { createLandmarkFilters, smoothLandmarks } from "../smoothing.js";
import { EventEngine } from "../events.js";
import { toScreen } from "./view.js";

export class HandPipeline {
  constructor() {
    this.tracks = { Left: null, Right: null };   // per-hand filters and state
    this.hands = { Left: null, Right: null };    // analyzed hands for this frame
    this.engine = new EventEngine();
  }

  // Drops all hand state (hands turned off, or model unavailable).
  reset() {
    this.tracks = { Left: null, Right: null };
    this.hands = { Left: null, Right: null };
    this.engine = new EventEngine();
  }

  // result: from Tracker.detect() (../tracker.js). settings: { swapHandedness, flipPalm, smoothing }.
  // Returns this.hands = { Left, Right }.
  process(result, now, video, settings) {
    const t = now / 1000;
    const lms = result.landmarks;
    const worlds = result.worldLandmarks;
    const hd = result.handedness;
    const gs = result.gestures;

    // Choose one detection per label (higher score wins).
    const best = {};
    for (let i = 0; i < lms.length; i++) {
      const cat = hd[i] && hd[i][0];
      if (!cat) continue;
      // The input is unmirrored, so MediaPipe's labels are swapped relative to the user's hands.
      let label = cat.categoryName;
      if (settings.swapHandedness) label = label === "Left" ? "Right" : "Left";
      if (!best[label] || cat.score > best[label].score) best[label] = { i, score: cat.score };
    }

    for (const key of ["Left", "Right"]) {
      this.hands[key] = null;
      if (!best[key]) this.tracks[key] = null;   // hand gone: reset filters and state
    }

    const vw = video.videoWidth || CONFIG.camera.width;
    const vh = video.videoHeight || CONFIG.camera.height;
    const smoothParams = settings.smoothing
      ? { minCutoff: CONFIG.smoothing.minCutoff, beta: CONFIG.smoothing.beta, dCutoff: CONFIG.smoothing.dCutoff }
      : null;

    for (const label of Object.keys(best)) {
      const { i, score } = best[label];
      if (!this.tracks[label]) {
        this.tracks[label] = { filters: createLandmarkFilters(), state: createHandState() };
      }
      const tr = this.tracks[label];
      const smoothed = smoothLandmarks(tr.filters, lms[i], t, smoothParams);
      this.hands[label] = analyzeHand({
        key: label,
        score,
        lm: smoothed,
        world: worlds[i],
        mlGesture: gs[i] && gs[i][0] ? gs[i][0] : null,
        flipPalm: settings.flipPalm,
        vw,
        vh,
        toScreen,
      }, tr.state, t);
    }
    return this.hands;
  }

  // Runs the hand event engine on the current hands. Returns events tagged with source = hand label.
  events(now, aspect) {
    const emitted = this.engine.update(this.hands, now, aspect);
    return emitted.map((e) => ({ time: e.time, source: e.hand, type: e.type, detail: e.detail }));
  }
}
