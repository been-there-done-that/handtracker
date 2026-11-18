# Gesture Lab — Implementation Spec

A single-page browser app. The user's mirrored webcam fills the screen, a hand skeleton is drawn on top, and a side panel shows **everything the system recognizes, live**. It also has a small "playground" for grabbing and zooming boxes by hand.

**Stack:** plain HTML + CSS + JavaScript ES modules. No framework, no npm, no build step.
**Run:** `python3 -m http.server 8000 --bind 127.0.0.1` in this folder, then open `http://localhost:8000`.
**Privacy:** all processing happens in the browser. Only the MediaPipe library and model are downloaded from CDNs.

Follow this spec exactly. If something is ambiguous, pick the simplest option and leave a `// NOTE:` comment.

---

## 1. Files

```
index.html          layout, loads styles.css and js/main.js (type="module")
styles.css
js/config.js        ALL thresholds and tunables in one exported CONFIG object
js/tracker.js       camera setup + MediaPipe GestureRecognizer + per-frame inference
js/smoothing.js     OneEuroFilter class
js/gestures.js      per-frame geometry: finger curls, pinches, orientation, pose classification
js/events.js        temporal logic: debounce, swipes, wave, pinch-click, hold, two-hand gestures
js/ui.js            canvas drawing (video, skeleton, labels) + side-panel DOM updates + event log
js/playground.js    draggable/scalable boxes
js/main.js          wires everything together, owns the requestAnimationFrame loop
```

Each module uses `export`/`import` with relative paths (`./config.js`). No globals except for debugging (`window.lab = state` is fine).

---

## 2. MediaPipe setup (`tracker.js`)

Use the **GestureRecognizer** task. It returns landmarks, world landmarks, handedness, **and** its own ML gesture label, so one model gives us everything (no separate HandLandmarker).

```js
import { FilesetResolver, GestureRecognizer } from
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const fileset = await FilesetResolver.forVisionTasks(
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");

recognizer = await GestureRecognizer.createFromOptions(fileset, {
  baseOptions: {
    modelAssetPath: "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task",
    delegate: "GPU",
  },
  runningMode: "VIDEO",
  numHands: 2,
  minHandDetectionConfidence: 0.5,
  minHandPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
});
```
- If creating with `"GPU"` throws, retry with `"CPU"`. Show the active delegate in the status bar.
- Camera: `getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })` into a hidden `<video autoplay playsinline muted>`. If permission is denied or no camera is found, show a clear full-screen error message.
- Per frame: only run inference if `video.currentTime !== lastVideoTime`. Call `recognizer.recognizeForVideo(video, performance.now())`. Measure the elapsed ms and expose it as `inferenceMs`.
- Result fields: `result.landmarks[i]` (21 × `{x,y,z}`, normalized 0..1 to the **unmirrored** image), `result.worldLandmarks[i]` (21 × `{x,y,z}` in meters, centered on the hand), `result.handedness[i][0]` (`{categoryName, score}`; some versions call it `result.handednesses`, so support both), and `result.gestures[i][0]` (`{categoryName, score}`).

### Handedness fix
MediaPipe assumes a mirrored (selfie) input. We pass the **raw, unmirrored** video, so its "Left"/"Right" labels are swapped relative to the user's real hands. **Swap them by default.** Add a settings checkbox "Swap handedness" (default ON) so this can be checked live.

### Hand identity
Use the corrected handedness label (`"Left"` / `"Right"`) as the hand's key. If both detected hands get the same label, keep the one with the higher score and drop the other. When a hand disappears, reset its filters and temporal state.

---

## 3. Coordinate spaces (important)

- **Image space:** MediaPipe's normalized `x,y` (0..1, unmirrored).
- **Screen space:** canvas pixels. The video is drawn **mirrored** and with **"cover" fit** (fills the canvas, crops overflow). Put this in one function in `ui.js` and use it for **every** landmark → screen conversion:

```js
// vw,vh = video.videoWidth/Height ; cw,ch = canvas size in CSS px
const scale = Math.max(cw / vw, ch / vh);
const dw = vw * scale, dh = vh * scale;
const ox = (cw - dw) / 2, oy = (ch - dh) / 2;
export function toScreen(x, y) {           // x,y normalized image coords
  return { x: ox + (1 - x) * dw, y: oy + y * dh };   // (1 - x) = mirror
}
```
Draw the video with the same transform: `ctx.save(); ctx.translate(ox + dw, oy); ctx.scale(-1, 1); ctx.drawImage(video, 0, 0, dw, dh); ctx.restore();`
- The canvas fills the whole window (it sits **behind** the side panel). Handle `devicePixelRatio` and window resize.
- **Motion space:** for velocity and swipe math, use mirrored normalized coords `mx = 1 - x`, `my = y` (0..1, so the user's right = +x). All motion thresholds below are in these units.
- **Pose geometry** (curl angles, pinch distances) uses **worldLandmarks** (meters, true 3D, not distorted by aspect ratio).

---

## 4. Smoothing (`smoothing.js`)

Implement a standard **One Euro filter** (Casiez et al.): `filter(value, timestampSeconds)`, with params `minCutoff`, `beta`, `dCutoff`.
- Apply it to each `x, y, z` of the 21 **image** landmarks for each hand (63 filters per hand). Use the smoothed values for drawing, motion and screen positions.
- World landmarks are **not** smoothed. Poses are debounced instead (section 6).
- Defaults: `minCutoff = 1.0`, `beta = 0.5`, `dCutoff = 1.0`. Add settings sliders for `minCutoff` (0.1–5) and `beta` (0–5), plus a "Smoothing" checkbox (default ON). When smoothing is off, use raw values.

---

## 5. Per-frame geometry (`gestures.js`)

Landmark indices: wrist 0; thumb 1,2,3,4; index 5,6,7,8; middle 9,10,11,12; ring 13,14,15,16; pinky 17,18,19,20. Tips = 4, 8, 12, 16, 20.

Let `W` = world landmarks. Hand size: `S = dist3(W[0], W[9])`.

### 5.1 Finger curl (0 = straight, 1 = fully curled)
Bend angle at joint `b` for the chain `a → b → c` = the angle between vectors `(b - a)` and `(c - b)`, in degrees (0 when straight).
- Index: joints 5 (chain 0→5→6), 6 (5→6→7), 7 (6→7→8). Middle, ring and pinky use the same pattern with their own indices (MCP chain starts at wrist 0).
- `curl = clamp(sumOfBends / CONFIG.fingerCurlMaxDeg, 0, 1)` with `fingerCurlMaxDeg = 240`.
- Thumb: joints 2 (1→2→3) and 3 (2→3→4). `curl = clamp(sum / CONFIG.thumbCurlMaxDeg, 0, 1)` with `thumbCurlMaxDeg = 90`.
- **Extra thumb rule:** the thumb counts as **curled** if `dist3(W[4], W[9]) / S < CONFIG.thumbTuckRatio` (0.55), i.e. the tip is tucked toward the middle-finger base, even if its own joints look straight.

**Finger state** (hysteresis per finger, remembered between frames):
- becomes `"extended"` when curl < `CONFIG.extendOn` (0.30)
- becomes `"curled"` when curl > `CONFIG.curlOn` (0.55)
- otherwise keeps its previous state (start as `"curled"`)

### 5.2 Pinches
For each finger tip `t` in [8, 12, 16, 20]: `d = dist3(W[4], W[t]) / S`.
- `strength = clamp(1 - (d - 0.15) / (0.70 - 0.15), 0, 1)` → shown as a meter.
- Active (with hysteresis): turns on when `d < CONFIG.pinchOn` (0.25) and off when `d > CONFIG.pinchOff` (0.38).
- `pinchPoint` (screen space) = midpoint of smoothed image landmarks 4 and 8, converted with `toScreen`.

### 5.3 Orientation and position
- **Roll:** the angle of the vector from wrist 0 to middle MCP 9 in **screen space**, in degrees, with 0 = fingers pointing straight up and positive = clockwise. Display as `-180..180`.
- **Palm facing:** using **unmirrored image** coords, `v1 = L[5] - L[0]`, `v2 = L[17] - L[0]`, `cz = v1.x * v2.y - v1.y * v2.x`. For the user's **Right** hand, `cz < 0` → `"palm"` (palm faces camera), else `"back"`. For the **Left** hand it's the opposite. Leave a `// NOTE: verify sign` comment and add a settings checkbox "Flip palm facing" (default OFF) that inverts the result.
- **Palm center:** the mean of smoothed image landmarks 0, 5, 9, 13, 17, in motion space and in screen space.
- **Proximity:** `dist2(L[0], L[9])` in motion space (aspect-corrected: multiply the x difference by `videoWidth / videoHeight`). Show it as a "near/far" meter, normalized to the range `0.1..0.45`.
- **Velocity:** the palm-center velocity in motion space (units/sec), from the difference to the previous frame, smoothed with an EMA (`alpha = 0.5`). Also report its magnitude as speed.

### 5.4 Static pose classification
Let `E(f)` mean finger `f` is extended and `C(f)` curled, for `f` in thumb, index, middle, ring, pinky. Check these **in order** and take the first match:

| # | Pose | Rule |
|---|------|------|
| 1 | `OK` | index pinch active AND E(middle) AND E(ring) AND E(pinky) |
| 2 | `PINCH` | index pinch active |
| 3 | `THUMBS_UP` | E(thumb), C(index..pinky), and the screen-space vector 2→4 points up (angle within 45° of straight up) |
| 4 | `THUMBS_DOWN` | same, but pointing down (within 45°) |
| 5 | `OPEN_PALM` | all 5 extended |
| 6 | `FIST` | C(index..pinky) (thumb anything) |
| 7 | `I_LOVE_YOU` | E(thumb), E(index), C(middle), C(ring), E(pinky) |
| 8 | `ROCK` | C(thumb), E(index), C(middle), C(ring), E(pinky) |
| 9 | `CALL_ME` | E(thumb), C(index), C(middle), C(ring), E(pinky) |
| 10 | `L_SHAPE` | E(thumb), E(index), C(middle), C(ring), C(pinky) |
| 11 | `PEACE` | E(index), E(middle), C(ring), C(pinky) |
| 12 | `POINT` | E(index), C(middle), C(ring), C(pinky) |
| 13 | `NONE` | otherwise |

Also compute **`fingerCount`** = the number of extended fingers (0–5).

Each pose gets an emoji label for the UI: OK 👌, PINCH 🤏, THUMBS_UP 👍, THUMBS_DOWN 👎, OPEN_PALM 🖐️, FIST ✊, I_LOVE_YOU 🤟, ROCK 🤘, CALL_ME 🤙, L_SHAPE 👆(L), PEACE ✌️, POINT ☝️, NONE ·.

### 5.5 ML comparison
Map MediaPipe's built-in gesture names onto ours: `Closed_Fist→FIST`, `Open_Palm→OPEN_PALM`, `Pointing_Up→POINT`, `Thumb_Up→THUMBS_UP`, `Thumb_Down→THUMBS_DOWN`, `Victory→PEACE`, `ILoveYou→I_LOVE_YOU`, `None→NONE`.
- Show the ML label and score next to our rule-based pose.
- Show a green ✓ when they agree and a grey ≠ when they don't. Only compare when our pose is one of the mappable poses; otherwise show "n/a".

---

## 6. Temporal logic (`events.js`)

Keep per-hand state: history of `{t, palm (motion), pose, pinchActive, proximity}` for the last 1.5 s.

**Debounced pose:** the "stable pose" only changes after the raw pose has been the same for `CONFIG.poseStableFrames` (4) consecutive frames. On a change, emit the event `POSE  Right: FIST → OPEN_PALM`.

**Events** (each pushes `{time, hand, type, detail}` to the log; respect the cooldowns):

| Event | Rule | Cooldown |
|---|---|---|
| `SWIPE_LEFT/RIGHT/UP/DOWN` | Not pinching. Within the last 300 ms, palm displacement along the dominant axis > 0.22 AND dominant > 2 × the other axis AND peak speed in the window > 1.2/s. Direction is in motion space (+x = right, +y = down). | 700 ms per hand |
| `WAVE` | Stable pose OPEN_PALM. In the last 1.2 s, the sign of x-velocity reverses ≥ 3 times, each segment between reversals moving ≥ 0.04 in x. | 1500 ms |
| `PINCH_CLICK` | Pinch turns on then off within 350 ms, and the palm moved < 0.03 meanwhile. | none |
| `DRAG_START` / `DRAG_END` | Pinch active and the palm moved > 0.03 since pinch start → DRAG_START (once). On pinch release after a drag → DRAG_END. | none |
| `HOLD` | Stable pose (not NONE) unchanged for ≥ 1000 ms → emit `HOLD <pose>` once, and don't re-emit until the pose changes. | — |
| `PUSH` (experimental) | Proximity rises by > 18% within 300 ms. | 800 ms |

**Two-hand state** (only when both hands are present). Compute every frame:
- `distance` between the palm centers (motion space, aspect-corrected as in 5.3)
- `angle` of the line from Left palm → Right palm (degrees)
- `bothPinching`

Two-hand events:
- `TWO_HAND_PINCH_START`: when both start pinching, store `startDistance` and `startAngle`. While it lasts, `zoom = distance / startDistance` and `rotate = angle - startAngle` (wrap to -180..180), both shown in the panel. Emit `TWO_HAND_PINCH_END` when it ends.
- `CLAP`: distance < 0.12 AND the distance shrank at > 1.0/s (over the last ~100 ms). Cooldown 800 ms.
- `FRAME`: both stable poses are L_SHAPE → emit once, and re-arm when either pose changes.

Event log: newest at the top, keep 40 entries, each formatted as `12:03:04.512  Right  SWIPE_LEFT`. A new event flashes briefly (CSS animation). Also show the most recent event as a big toast centered at the top of the screen for 1 s.

---

## 7. Drawing on the canvas (`ui.js`)

Each frame, in order:
1. The mirrored video (cover fit, section 3).
2. A very light dark overlay (`rgba(0,0,0,0.15)`) so the drawings stand out.
3. For each hand, the skeleton: draw bones using the standard 21-point connections (wrist to each finger's MCP, along each finger, plus the palm line 5–9–13–17), each finger in its own color (thumb `#ff6b6b`, index `#ffd93d`, middle `#6bcb77`, ring `#4d96ff`, pinky `#c77dff`), line width 3. Joints are small white dots. Fingertips are bigger: filled when the finger is extended, hollow ring when curled.
4. Active pinch: a glowing circle at `pinchPoint`, with its radius shrinking as strength grows.
5. A floating label above the hand's bounding box: `Right · ✌️ PEACE · 2`, with the hand name, stable pose emoji + name, and finger count, on a rounded semi-transparent pill.
6. A cursor dot on the index fingertip (8) of each hand (Right = cyan, Left = magenta).
7. Two hands present: a dashed line between the palm centers, with the distance shown at its midpoint. While two-hand pinching, also show `zoom ×1.35  rot +12°`.
8. Debug mode (key **D**): draw the landmark index numbers next to every point.
9. The playground, when enabled (section 8).

## 8. Playground (`playground.js`)

Toggle with key **P** or a checkbox (default ON).
- Three rounded boxes (160×160, colors `#ff6b6b`, `#4d96ff`, `#6bcb77`, alpha 0.8) placed at 30%, 50% and 70% of the canvas width, at mid height (avoid the panel area). Each box has `{x, y, size, angle, scale}`.
- **Grab:** when a hand's pinch turns on and its `pinchPoint` is inside a box (take the topmost), that hand holds the box. The box keeps its offset from the pinch point and follows it. On release it drops. A held box gets a white outline.
- **Two-hand scale/rotate:** if one hand holds a box and the other hand also pinches, apply `scale = startScale * zoom` (clamped 0.3–3) and `angle = startAngle + rotate`, using the two-hand values from section 6.
- **Hover:** a box under any index-tip cursor gets a subtle glow.
- **Reset:** stable pose OPEN_PALM HOLD on either hand **while** the playground is on → reset all boxes (and log `RESET`).

## 9. Side panel (DOM, right side, 340px wide, `index.html` + `ui.js`)

A dark glass panel (`rgba(10,12,20,0.72)`, `backdrop-filter: blur(10px)`), scrollable, with monospace numbers. Sections:

1. **Status:** model state (loading… / ready / error), delegate (GPU/CPU), render FPS, inference ms, hands detected.
2. **Right hand** and **Left hand** cards (greyed "not detected" when absent). Each shows:
   - Big pose: emoji + name + "stable for 1.4s"
   - ML label + score + agreement badge (5.5)
   - Handedness confidence
   - 5 finger rows: name, curl meter (bar 0–100%), state chip (extended/curled)
   - 4 pinch rows (thumb↔index/middle/ring/pinky): strength meter, lit when active
   - Roll °, palm/back, proximity meter, speed, finger count
3. **Two hands:** distance, angle, both pinching, zoom, rotate (or "need both hands").
4. **Event log** (section 6).
5. **Settings:** Smoothing checkbox + minCutoff/beta sliders, Swap handedness, Flip palm facing, Playground, Debug indices. Keys: P = playground, D = debug, S = smoothing, H = hide panel.

Update the DOM **at most ~15 times/sec** (throttle) to keep things fast. The canvas still draws every frame. Build the DOM once at startup, then only change text, widths and classes; don't rebuild it with innerHTML every frame.

## 10. Main loop (`main.js`)

```
init: build UI → start camera → load recognizer (show "loading model…" overlay) → start loop
loop (requestAnimationFrame):
  now = performance.now()
  result = tracker.detect(now)            // null if the video frame hasn't changed → reuse last hands
  hands  = process(result)                // handedness fix, smoothing, gestures.js
  events.update(hands, now)               // temporal + two-hand
  playground.update(hands, twoHand)
  ui.draw(...) ; ui.updatePanel(...) (throttled)
```
Count render FPS as an average over 1 s.

## 11. Style
Dark, clean, modern. Font: `system-ui` for text, `ui-monospace` for numbers. Accent cyan `#22d3ee`. Meters are 6px-high rounded bars with smooth width transitions (`transition: width 80ms`). The whole page has no scrollbars; only the panel scrolls.

## 12. Done when
- [ ] `python3 -m http.server 8000 --bind 127.0.0.1` + `http://localhost:8000` shows the mirrored webcam full-screen with the panel on the right
- [ ] Both hands are tracked with colored skeletons; raising the right hand shows "Right"
- [ ] Every pose in 5.4 can be made and is shown, along with the ML label and agreement
- [ ] Swipes, wave, pinch-click, drag, hold, clap and two-hand pinch zoom/rotate all appear in the log
- [ ] Boxes can be grabbed, moved, scaled and rotated
- [ ] No console errors; `node --check` passes on every `js/*.js` file
- [ ] All thresholds live in `js/config.js`
