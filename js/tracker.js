// Camera setup + MediaPipe GestureRecognizer + per-frame inference.

import { FilesetResolver, GestureRecognizer } from
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
import { CONFIG } from "./config.js";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

// Turns a getUserMedia / environment failure into a message for the full-screen error.
export function classifyCameraError(e) {
  const name = e && e.name;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return {
      title: "Camera API unavailable",
      message: "This browser cannot access the camera here. Open the app via http://localhost:8000 (not file://).",
    };
  }
  if (name === "NotAllowedError" || name === "SecurityError") {
    return {
      title: "Camera permission denied",
      message: "Allow camera access for this site in your browser settings, then reload the page.",
    };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return { title: "No camera found", message: "Connect a webcam and reload the page." };
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return { title: "Camera busy", message: "The camera is in use by another application. Close it and reload." };
  }
  return { title: "Camera error", message: (e && e.message) || String(e) };
}

export class Tracker {
  constructor() {
    this.video = null;
    this.recognizer = null;
    this.delegate = null;     // "GPU" or "CPU" once the model is created
    this.lastVideoTime = -1;
    this.inferenceMs = 0;
  }

  async startCamera(videoEl) {
    this.video = videoEl;
    const { width, height } = CONFIG.camera;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: width }, height: { ideal: height } },
      audio: false,
    });
    videoEl.srcObject = stream;
    await new Promise((resolve) => {
      if (videoEl.readyState >= 1) resolve();
      else videoEl.onloadedmetadata = () => resolve();
    });
    try {
      await videoEl.play();
    } catch (e) {
      console.warn("video.play() rejected", e);
    }
  }

  async loadModel() {
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: "VIDEO",
      numHands: CONFIG.detection.numHands,
      minHandDetectionConfidence: CONFIG.detection.minHandDetectionConfidence,
      minHandPresenceConfidence: CONFIG.detection.minHandPresenceConfidence,
      minTrackingConfidence: CONFIG.detection.minTrackingConfidence,
    });
    try {
      this.recognizer = await GestureRecognizer.createFromOptions(fileset, options("GPU"));
      this.delegate = "GPU";
    } catch (e) {
      console.warn("GPU delegate failed, retrying on CPU", e);
      this.recognizer = await GestureRecognizer.createFromOptions(fileset, options("CPU"));
      this.delegate = "CPU";
    }
  }

  // Returns a normalized result, or null when the video frame has not changed since last call.
  detect() {
    const v = this.video;
    if (!this.recognizer || !v || v.readyState < 2) return null;
    if (v.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = v.currentTime;

    const t0 = performance.now();
    const res = this.recognizer.recognizeForVideo(v, t0);
    this.inferenceMs = performance.now() - t0;

    return {
      landmarks: res.landmarks || [],
      worldLandmarks: res.worldLandmarks || [],
      // some MediaPipe versions name this field "handednesses"
      handedness: res.handedness || res.handednesses || [],
      gestures: res.gestures || [],
    };
  }
}
