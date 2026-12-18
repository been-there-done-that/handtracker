// Records per-frame hand metrics to a JSON file, so pinch thresholds can be tuned
// from real data instead of by feel. While recording, hold SPACE to label frames
// as "a pinch was intended" - that label is the ground truth for threshold tuning.

export class Recorder {
  constructor(maxFrames = 20000) {
    this.maxFrames = maxFrames;
    this.frames = [];
    this.lastFrames = [];    // most recent completed recording
    this.recording = false;
    this.label = false;      // SPACE held
  }

  start() {
    if (this.frames.length) this.lastFrames = this.frames;
    this.frames = [];
    this.recording = true;
  }

  stop() {
    this.recording = false;
  }

  push(frame) {
    if (!this.recording || this.frames.length >= this.maxFrames) return;
    this.frames.push({ ...frame, labelPinch: this.label });
  }

  // Frames that Export would write: the live recording, or the last completed one.
  exportFrames() {
    return this.frames.length ? this.frames : this.lastFrames;
  }

  summary() {
    return {
      recording: this.recording,
      frames: this.frames.length,
      exportable: this.exportFrames().length,
      label: this.label,
    };
  }

  // Downloads the recording as JSON. meta carries settings + current thresholds.
  exportJson(meta) {
    const data = {
      exportedAt: new Date().toISOString(),
      ...meta,
      frames: this.exportFrames(),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `handlab-${Date.now()}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
