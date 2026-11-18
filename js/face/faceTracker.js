// FaceLandmarker setup and per-frame detection. Hands use ../tracker.js instead.

import { FilesetResolver, FaceLandmarker } from
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
import { FACE_CONFIG } from "./config.js";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

// Connection lists for drawing, taken from the library so we do not hard-code the mesh.
export const FACE_LANDMARKS_TESSELATION = FaceLandmarker.FACE_LANDMARKS_TESSELATION;
export const FACE_LANDMARKS_FACE_OVAL = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL;
export const FACE_LANDMARKS_LIPS = FaceLandmarker.FACE_LANDMARKS_LIPS;
export const FACE_LANDMARKS_LEFT_EYE = FaceLandmarker.FACE_LANDMARKS_LEFT_EYE;
export const FACE_LANDMARKS_RIGHT_EYE = FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE;
export const FACE_LANDMARKS_LEFT_EYEBROW = FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW;
export const FACE_LANDMARKS_RIGHT_EYEBROW = FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW;
export const FACE_LANDMARKS_LEFT_IRIS = FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS;
export const FACE_LANDMARKS_RIGHT_IRIS = FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS;

export class FaceTracker {
  constructor() {
    this.landmarker = null;
    this.delegate = null;      // "GPU" or "CPU" once the model is created
    this.lastVideoTime = -1;
    this.inferenceMs = 0;
  }

  async loadModel() {
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: "VIDEO",
      numFaces: FACE_CONFIG.model.numFaces,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    try {
      this.landmarker = await FaceLandmarker.createFromOptions(fileset, options(FACE_CONFIG.model.delegate));
      this.delegate = FACE_CONFIG.model.delegate;
    } catch (e) {
      console.warn("GPU delegate failed for the face model, retrying on CPU", e);
      this.landmarker = await FaceLandmarker.createFromOptions(fileset, options("CPU"));
      this.delegate = "CPU";
    }
  }

  // Returns { faces, inferenceMs } or null when the video frame has not changed since last call.
  // faces: [{ landmarks, blendshapes, matrix }]
  //   landmarks  478 normalized, unmirrored points; 468..477 are irises
  //   blendshapes { name: score }
  //   matrix     16 numbers, column-major (or null when missing)
  detect(video) {
    if (!this.landmarker || !video || video.readyState < 2) return null;
    if (video.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = video.currentTime;

    const t0 = performance.now();
    const res = this.landmarker.detectForVideo(video, t0);
    this.inferenceMs = performance.now() - t0;

    const lms = res.faceLandmarks || [];
    const blends = res.faceBlendshapes || [];
    const mats = res.facialTransformationMatrixes || [];
    const faces = [];
    for (let i = 0; i < lms.length; i++) {
      const bs = {};
      const cats = blends[i] && blends[i].categories ? blends[i].categories : [];
      for (const c of cats) bs[c.categoryName] = c.score;
      const mat = mats[i] && mats[i].data ? mats[i].data : null;
      faces.push({ landmarks: lms[i], blendshapes: bs, matrix: mat });
    }
    return { faces, inferenceMs: this.inferenceMs };
  }
}
