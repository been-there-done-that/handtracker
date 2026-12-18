// Unit tests for the pure hand-tracking math (pinch, facing, filter).
// Run with: node --test test/

import test from "node:test";
import assert from "node:assert/strict";

// 21-point landmark fixture. Defaults to zeros; pass { index: {x,y,z} } to set joints.
function makeLandmarks(entries = {}) {
  const pts = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  for (const [i, p] of Object.entries(entries)) pts[Number(i)] = { x: 0, y: 0, z: 0, ...p };
  return pts;
}

// ---------------------------------------------------------------------------
// pinch.js
// ---------------------------------------------------------------------------

import { pinchRatio, createPinchState, updatePinch, calibratePinch } from "../js/hands/pinch.js";

test("pinchRatio normalizes tip distance by palm width", () => {
  // Palm width = |x5 - x17| = 0.2. Thumb tip to index tip = 0.05. Ratio = 0.25.
  const world = makeLandmarks({
    5: { x: 0.1, y: 0 },
    17: { x: -0.1, y: 0 },
    4: { x: 0, y: 0, z: 0 },
    8: { x: 0.05, y: 0, z: 0 },
    7: { x: 0.2, y: 0, z: 0 },   // DIP and PIP farther than the tip
    6: { x: 0.2, y: 0, z: 0 },
  });
  assert.ok(Math.abs(pinchRatio(world, 8) - 0.25) < 1e-9);
});

test("pinchRatio is infinite when the palm width degenerates", () => {
  const world = makeLandmarks({ 4: { x: 1 }, 8: { x: 2 } }); // palm width 0
  assert.equal(pinchRatio(world, 8), Infinity);
});

test("updatePinch needs consecutive frames before turning on", () => {
  const cfg = { onRatio: 0.30, offRatio: 0.45, onFrames: 2, offFrames: 2 };
  const st = createPinchState();
  const tight = { index: 0.20, middle: 0.20, ring: 0.20, pinky: 0.20 };

  let r = updatePinch(st, tight, cfg);
  assert.equal(r.index.active, false, "one frame is not enough");
  r = updatePinch(st, tight, cfg);
  assert.equal(r.index.active, true, "second frame confirms the pinch");
});

test("updatePinch keeps the pinch between the on and off thresholds", () => {
  const cfg = { onRatio: 0.30, offRatio: 0.45, onFrames: 1, offFrames: 1 };
  const st = createPinchState();
  const pinned = { index: 0.20, middle: 0.20, ring: 0.20, pinky: 0.20 };
  const between = { index: 0.35, middle: 0.35, ring: 0.35, pinky: 0.35 };

  updatePinch(st, pinned, cfg);
  const r = updatePinch(st, between, cfg);
  assert.equal(r.index.active, true, "0.35 is inside the hysteresis band");
});

test("updatePinch releases after offFrames above the off threshold", () => {
  const cfg = { onRatio: 0.30, offRatio: 0.45, onFrames: 1, offFrames: 2 };
  const st = createPinchState();
  const pinned = { index: 0.20, middle: 0.20, ring: 0.20, pinky: 0.20 };
  const open = { index: 0.80, middle: 0.80, ring: 0.80, pinky: 0.80 };

  updatePinch(st, pinned, cfg);
  let r = updatePinch(st, open, cfg);
  assert.equal(r.index.active, true, "one open frame is not enough to release");
  r = updatePinch(st, open, cfg);
  assert.equal(r.index.active, false, "second open frame releases");
});

test("updatePinch strength is 1 at the on threshold and 0 at the off threshold", () => {
  const cfg = { onRatio: 0.30, offRatio: 0.45, onFrames: 1, offFrames: 1 };
  const st = createPinchState();
  const r = updatePinch(st, { index: 0.30, middle: 0.30, ring: 0.30, pinky: 0.30 }, cfg);
  assert.equal(r.index.strength, 1);
  const r2 = updatePinch(st, { index: 0.45, middle: 0.45, ring: 0.45, pinky: 0.45 }, cfg);
  assert.equal(r2.index.strength, 0);
});

test("calibratePinch derives thresholds from the tightest observed ratio", () => {
  const { onRatio, offRatio } = calibratePinch(0.20);
  assert.ok(Math.abs(onRatio - 0.25) < 1e-9);
  assert.ok(Math.abs(offRatio - 0.375) < 1e-9);
});

test("calibratePinch clamps out-of-range measurements", () => {
  const tiny = calibratePinch(0.01);
  assert.ok(tiny.onRatio >= 0.15, "on threshold has a floor");
  const huge = calibratePinch(5);
  assert.ok(huge.offRatio <= 0.9, "off threshold has a ceiling");
});

// ---------------------------------------------------------------------------
// facing.js
// ---------------------------------------------------------------------------

import { palmNormalZ, createFacingState, updateFacing } from "../js/hands/facing.js";

const FACE_CFG = { edgeLow: 0.25, edgeHigh: 0.35 };

test("palmNormalZ is 1 when the palm plane faces the camera", () => {
  // (5-0) = +x, (17-0) = +y  ->  normal = +z
  const lm = makeLandmarks({ 5: { x: 1, y: 0 }, 17: { x: 0, y: 1 } });
  assert.ok(Math.abs(palmNormalZ(lm) - 1) < 1e-9);
});

test("palmNormalZ is 0 when the hand is edge-on", () => {
  // (5-0) = +x, (17-0) = +z  ->  normal lies in the image plane
  const lm = makeLandmarks({ 5: { x: 1, y: 0 }, 17: { x: 0, y: 0, z: 1 } });
  assert.equal(palmNormalZ(lm), 0);
});

test("palmNormalZ is 0 for degenerate landmarks", () => {
  const lm = makeLandmarks({ 5: { x: 1, y: 0 }, 17: { x: 1, y: 0 } });
  assert.equal(palmNormalZ(lm), 0);
});

test("updateFacing uses the hand's own palm/back convention", () => {
  const st = createFacingState();
  assert.equal(updateFacing(st, -0.9, "Right", false, FACE_CFG).facing, "palm");
  assert.equal(updateFacing(createFacingState(), 0.9, "Right", false, FACE_CFG).facing, "back");
  assert.equal(updateFacing(createFacingState(), 0.9, "Left", false, FACE_CFG).facing, "palm");
});

test("updateFacing flip inverts palm and back", () => {
  assert.equal(updateFacing(createFacingState(), -0.9, "Right", true, FACE_CFG).facing, "back");
});

test("updateFacing reports edge when the hand is sideways", () => {
  const r = updateFacing(createFacingState(), 0.1, "Right", false, FACE_CFG);
  assert.equal(r.facing, "edge");
});

test("updateFacing keeps palm through the hysteresis band, then drops to edge", () => {
  const st = createFacingState();
  updateFacing(st, -0.9, "Right", false, FACE_CFG);          // palm
  assert.equal(updateFacing(st, -0.30, "Right", false, FACE_CFG).facing, "palm");
  assert.equal(updateFacing(st, -0.10, "Right", false, FACE_CFG).facing, "edge");
});

test("updateFacing exposes the facing angle (0 edge, 90 square)", () => {
  const st = createFacingState();
  assert.equal(updateFacing(st, 1, "Right", false, FACE_CFG).angleDeg, 90);
  assert.equal(updateFacing(st, 0, "Right", false, FACE_CFG).angleDeg, 0);
});

// ---------------------------------------------------------------------------
// filter.js
// ---------------------------------------------------------------------------

import { OneEuroFilter } from "../js/hands/filter.js";

test("OneEuroFilter returns the first sample unchanged", () => {
  const f = new OneEuroFilter();
  assert.equal(f.filter(0.4, 0), 0.4);
});

test("OneEuroFilter converges on a constant input", () => {
  const f = new OneEuroFilter();
  let v = 0;
  for (let i = 0; i < 120; i++) v = f.filter(1, i / 30);
  assert.ok(Math.abs(v - 1) < 1e-3, `expected ~1, got ${v}`);
});

test("OneEuroFilter survives a non-increasing timestamp", () => {
  const f = new OneEuroFilter();
  f.filter(0, 1);
  const v = f.filter(1, 1); // dt = 0
  assert.ok(Number.isFinite(v), "must not produce NaN");
});

test("OneEuroFilter with a lower minCutoff smooths a step more", () => {
  const slow = new OneEuroFilter({ minCutoff: 0.2, beta: 0, dCutoff: 1 });
  const fast = new OneEuroFilter({ minCutoff: 4, beta: 0, dCutoff: 1 });
  // Seed both at 0 so the step to 1 is what gets filtered.
  slow.filter(0, 0);
  fast.filter(0, 0);
  let s = 0, q = 0;
  for (let i = 1; i <= 5; i++) {
    s = slow.filter(1, i / 30);
    q = fast.filter(1, i / 30);
  }
  assert.ok(s < q, `slow (${s}) should lag behind fast (${q})`);
});

// ---------------------------------------------------------------------------
// recorder.js
// ---------------------------------------------------------------------------

import { Recorder } from "../js/hands/recorder.js";

test("Recorder does not record when stopped", () => {
  const r = new Recorder(10);
  r.push({ a: 1 });
  assert.equal(r.frames.length, 0);
});

test("Recorder respects maxFrames", () => {
  const r = new Recorder(2);
  r.start();
  r.push({}); r.push({}); r.push({});
  assert.equal(r.frames.length, 2);
});

test("Recorder keeps the completed recording when a new one starts", () => {
  const r = new Recorder(10);
  r.start();
  r.push({ a: 1 });
  r.push({ a: 2 });
  r.stop();
  r.start();
  assert.equal(r.frames.length, 0, "the live recording was reset");
  assert.equal(r.exportFrames().length, 2, "the completed recording is still exportable");
  r.push({ a: 3 });
  assert.equal(r.exportFrames().length, 1, "a non-empty live recording wins");
});

test("pinchRatio uses the nearest of tip, DIP and PIP joints", () => {
  // Palm width 0.2. Index tip is 0.3 away, DIP 0.1, PIP 0.2 -> nearest is the DIP.
  const world = makeLandmarks({
    5: { x: 0.1 }, 17: { x: -0.1 },
    4: { x: 0 },
    8: { x: 0.3 },
    7: { x: 0.1 },
    6: { x: 0.2 },
  });
  assert.ok(Math.abs(pinchRatio(world, 8) - 0.5) < 1e-9);
});
