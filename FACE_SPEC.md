# Face Lab — Implementation Spec

A second page, `face.html`, next to the existing hand lab (`index.html`). It shows the mirrored webcam full-screen and tracks the **face** (head pose, eyes, gaze, brows, mouth, expressions, distance), with **hand tracking running at the same time**. It also has two playgrounds (cartoon puppet, hands-free face mouse), a 9-dot gaze calibration, a funny "two faces" mode, and face + hand combo gestures.

**Stack:** same as the hand lab: plain HTML/CSS/JS ES modules, no npm, no build step. Run with `python3 -m http.server 8000 --bind 127.0.0.1` and open `http://localhost:8000/face.html`.

## 0. Hard rules
- **Do not change the hand lab's behavior.** Don't edit any existing `js/*.js` file or `styles.css`. The only allowed edit to existing files: add one small fixed nav link to `index.html` (see §13).
- All new code goes in `face.html`, `face.css`, and `js/face/*.js`. New modules **may import** from the existing `../tracker.js`, `../gestures.js`, `../events.js`, `../smoothing.js`, `../config.js` (read-only reuse).
- All thresholds go in `js/face/config.js` (`FACE_CONFIG`).
- If something is ambiguous, pick the simplest option and leave a `// NOTE:` comment.

---

## 1. Files

```
face.html                 layout; links styles.css (reuse classes) + face.css; loads js/face/main.js
face.css                  face-specific styles only
js/face/config.js         FACE_CONFIG: every threshold/tunable
js/face/faceTracker.js    FaceLandmarker setup + detect
js/face/hands.js          HandPipeline: hand processing (copy of processResult logic from js/main.js)
js/face/faceMetrics.js    per-frame face geometry: pose, eyes, gaze, mouth, distance, expression
js/face/faceEvents.js     temporal: blink/wink, nod/shake, tilt, look-away, expression/mouth/brow events, talking, two-face mode
js/face/combos.js         face + hand combo gestures, attention gate
js/face/calibration.js    9-dot gaze calibration + linear regression
js/face/puppet.js         2D cartoon face playground
js/face/faceMouse.js      nose-cursor playground with targets
js/face/funny.js          two-faces mode drawing (googly eyes, mustaches, banner)
js/face/view.js           cover transform + all canvas drawing for face/hands overlays
js/face/panel.js          side panel DOM, event log, toast
js/face/main.js           wiring + requestAnimationFrame loop
```

---

## 2. Models and camera

**Camera + hand model:** reuse `Tracker` from `../tracker.js`. Call `tracker.startCamera(video)` once. If hands are enabled, call `tracker.loadModel()`; `tracker.detect()` gives hand results exactly as in the hand lab.

**Face model (`faceTracker.js`):**
```js
import { FilesetResolver, FaceLandmarker } from
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
const fileset = await FilesetResolver.forVisionTasks(
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
faceLandmarker = await FaceLandmarker.createFromOptions(fileset, {
  baseOptions: {
    modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    delegate: "GPU",            // on failure retry with "CPU" (same pattern as tracker.js)
  },
  runningMode: "VIDEO",
  numFaces: 2,                  // we support 1 face; 2 only to detect "two faces" mode
  outputFaceBlendshapes: true,
  outputFacialTransformationMatrixes: true,
});
```
- `detect(video)`: only run when `video.currentTime` changed (keep its own `lastVideoTime`), call `faceLandmarker.detectForVideo(video, performance.now())`, measure `inferenceMs`.
- Return `{ faces: [{ landmarks, blendshapes, matrix }] }`, where:
  - `landmarks` = `res.faceLandmarks[i]` (478 points `{x,y,z}`, normalized, **unmirrored**; 468–477 are the irises)
  - `blendshapes` = an object `{ name: score }` built from `res.faceBlendshapes[i].categories`
  - `matrix` = `res.facialTransformationMatrixes[i].data` (16 numbers)
- Connection lists for drawing come from static constants on `FaceLandmarker`: `FACE_LANDMARKS_TESSELATION`, `FACE_LANDMARKS_FACE_OVAL`, `FACE_LANDMARKS_LIPS`, `FACE_LANDMARKS_LEFT_EYE`, `FACE_LANDMARKS_RIGHT_EYE`, `FACE_LANDMARKS_LEFT_EYEBROW`, `FACE_LANDMARKS_RIGHT_EYEBROW`, `FACE_LANDMARKS_LEFT_IRIS`, `FACE_LANDMARKS_RIGHT_IRIS` (arrays of `{start, end}`). Export them from `faceTracker.js`. Don't hard-code mesh connections.

**Loading:** show the overlay "loading face model…" then "loading hand model…". Load the face model first; if the hand model fails, keep running face-only and show the error in the status.

**Per frame:** run face detection every new video frame. Run hand detection on every Nth new frame (`FACE_CONFIG.hands.everyNth`, default 1) when hands are enabled. When hands are disabled, skip hand detection and hide hand UI.

---

## 3. Coordinates (`view.js`)
Use the same cover-fit + mirror transform as the hand lab (copy it; don't import `../ui.js`, because its module state is tied to the hand panel):
```js
scale = Math.max(cw / vw, ch / vh); dw = vw*scale; dh = vh*scale; ox = (cw-dw)/2; oy = (ch-dh)/2;
toScreen(x, y) = { x: ox + (1 - x) * dw, y: oy + y * dh }
```
- Draw the video mirrored with the same transform. Handle `devicePixelRatio` (cap at 2) and resize.
- **Pixel space** for geometry: `P(i) = { x: lm[i].x * vw, y: lm[i].y * vh, z: lm[i].z * vw }` (unmirrored, aspect-correct).
- **Mirrored normalized space** for motion and cursors: `mx = 1 - x`, `my = y`.

**Left/right naming:** "Left eye" always means the **user's** left eye. In the mirrored view, the user's left eye is on the **left of the screen** (smaller screen x). Assign eye contours and irises by comparing screen x; don't trust MediaPipe's naming. Blendshape names like `eyeBlinkLeft` may refer to the opposite eye because the input is unmirrored. Add a setting **"Swap face L/R blendshapes"** (default **ON**, mirroring the hand lab's handedness swap) that swaps every `...Left` ↔ `...Right` blendshape pair. Leave `// NOTE: verify by winking`.

---

## 4. Smoothing
- Use `createLandmarkFilters`-style One Euro filtering from `../smoothing.js` on all 478 landmarks (x, y, z). If `createLandmarkFilters` assumes 21 points, create your own array of `OneEuroFilter` instances (import the class). Defaults: `minCutoff 1.0`, `beta 0.5`, `dCutoff 1.0`; one "Smoothing" checkbox.
- **Blendshapes are not smoothed for event logic** (smoothing delays blinks). For display meters only, apply an EMA (`alpha = 0.5`).
- Reset filters when the face is lost.

---

## 5. Per-frame metrics (`faceMetrics.js`)

Key landmark indices (MediaPipe face mesh):

| What | Indices |
|---|---|
| Eye A (corners / upper / lower lid) | outer 33, inner 133; EAR set `[33,160,158,133,153,144]` |
| Eye B | inner 362, outer 263; EAR set `[362,385,387,263,373,380]` |
| Iris centers | 468 and 473; iris edges: 469/471 (horizontal) for one, 474/476 for the other |
| Nose tip | 1 |
| Forehead top / chin | 10 / 152 |
| Cheeks (face edges) | 234 / 454 |
| Mouth | inner lips 13 (upper), 14 (lower); corners 61, 291 |

**Iris ↔ eye pairing:** assign each iris center to the eye whose corner midpoint is nearest (don't assume index order).

### 5.1 Head pose
`matrix` is a 4×4 in **column-major** order. With `d = matrix`: `r00=d[0], r10=d[1], r20=d[2], r21=d[6], r22=d[10]`.
```
pitch = atan2(r21, r22)
yaw   = atan2(-r20, sqrt(r21² + r22²))
roll  = atan2(r10, r00)            (all in degrees)
```
Multiply by `FACE_CONFIG.head.signs = { yaw: 1, pitch: 1, roll: 1 }`. The intended convention: **yaw + = user turns toward their right** (screen right in the mirror), **pitch + = looking up**, **roll + = head tilted clockwise on screen**. Leave `// NOTE: verify signs`.
- Settings button **"Zero head pose"** (key Z): store the current yaw/pitch/roll as the neutral pose and subtract it from then on.
- Debug mode (key D) shows the raw matrix values and the raw yaw/pitch/roll in the panel, so the signs can be checked.

### 5.2 Distance from camera (iris size)
`irisPx` = mean pixel distance of the two iris horizontal edge pairs (469↔471, 474↔476) in pixel space.
`focalPx = (vw / 2) / tan(hfov / 2)` with `FACE_CONFIG.distance.hfovDeg = 60`.
`distanceCm = focalPx * 1.17 / irisPx` (the human iris is about 11.7 mm across). Smooth with an EMA (0.2). Label it "≈" in the UI; it's approximate (±15–20%).

### 5.3 Eyes
- `ear` per eye = `(|p2−p6| + |p3−p5|) / (2·|p1−p4|)` on the EAR sets (pixel space). Shown as a number.
- `openness` per eye = `1 − eyeBlink<Side>` blendshape. Shown as a meter.
- Also show `eyeSquint`, `eyeWide` (average of L and R) as meters.

### 5.4 Gaze
- **Horizontal (iris geometry):** for each eye, in mirrored screen space, let `c1` = the eye corner with the smaller screen x and `c2` the other. `t = dot(iris − c1, c2 − c1) / |c2 − c1|²` (0..1). `gx = mean over both eyes of (t − 0.5) * 2 * FACE_CONFIG.gaze.gainX` (gainX 2.5), clamped to −1..1. +x = looking toward screen right.
- **Vertical (blendshapes):** `gy = mean(eyeLookDownL, eyeLookDownR) − mean(eyeLookUpL, eyeLookUpR)`, times `gainY` (1.5), clamped to −1..1. +y = looking down.
- Smooth `gx` and `gy` with One Euro filters.
- **Direction label** (with hysteresis): LEFT / RIGHT when |gx| > 0.30 (release < 0.20); UP / DOWN when |gy| > 0.35 (release < 0.25); combine into e.g. `UP-LEFT` or `CENTER`.
- **Don't update gaze while the eyes are closed** (blink > 0.5); hold the last value.

### 5.5 Mouth, brows, misc (blendshape-based meters)
- `jawOpen`
- `smile` = mean(mouthSmileLeft, mouthSmileRight)
- `frown` = mean(mouthFrownL, R)
- `pucker` = mouthPucker
- `funnel` = mouthFunnel
- `cheekPuff`
- `browRaise` = max(browInnerUp, mean(browOuterUpL, R))
- `browDown` = mean(browDownL, R)
- `sneer` = mean(noseSneerL, R)
- `mouthLeft`, `mouthRight`
- `lipPress` = mean(mouthPressL, R)
- **Mouth aspect** (geometry) = `|P13 − P14| / |P61 − P291|`, shown as a number.

### 5.6 Expression (priority order, first match)

| Expression | Emoji | Rule |
|---|---|---|
| SURPRISED | 😮 | jawOpen > 0.35 AND browRaise > 0.35 |
| KISS | 😗 | pucker > 0.6 |
| PUFF | 🐡 | cheekPuff > 0.4 |
| HAPPY | 😀 | smile > 0.5 |
| ANGRY | 😠 | browDown > 0.4 AND smile < 0.2 |
| SAD | 😢 | frown > 0.3 AND browInnerUp > 0.2 |
| MOUTH_OPEN | 😲 | jawOpen > 0.4 |
| NEUTRAL | 😐 | otherwise |

Debounce: the stable expression changes after 4 consecutive frames. All numbers live in config. Add a muted UI note: "Expressions = muscle-movement heuristics, not emotion detection."

---

## 6. Temporal events (`faceEvents.js`)
Events are `{ time, source: "Face" | "Left" | "Right" | "Both" | "Combo", type, detail }`. Keep a 2 s history of `{t, yaw, pitch, roll, blinkL, blinkR, jawOpen, gx, gy}`.

| Event | Rule | Cooldown |
|---|---|---|
| `BLINK` | Both eyes: blink > 0.5 (closed) then < 0.35 (open) within 400 ms. Count blinks; show **blinks/min** over a rolling 60 s window. | — |
| `LONG_BLINK` | Both eyes closed for 400–1500 ms, then open (used as a click by the face mouse). | — |
| `WINK_LEFT` / `WINK_RIGHT` | One eye closed (> 0.5) for 120–1200 ms while the other stayed open (< 0.3) the **whole** time; emit when it reopens. | 500 ms |
| `EYES_CLOSED` | Both closed > 2000 ms → emit once; `EYES_OPEN` when they reopen. | — |
| `NOD` | In the last 1.2 s, pitch velocity changes sign ≥ 2 times, each swing ≥ 8°, and the yaw range < half the pitch range. Detail "yes". | 1200 ms |
| `SHAKE` | Same on yaw, swing ≥ 10°, with the pitch range < half the yaw range. Detail "no". | 1200 ms |
| `TILT_LEFT` / `TILT_RIGHT` | \|roll\| > 15° held 300 ms → emit once; re-arm when \|roll\| < 8°. | — |
| `LOOK_AWAY` / `LOOK_BACK` | \|yaw\| > 30° or \|pitch\| > 25° for > 500 ms → LOOK_AWAY (sets `attention = false`); back within the limits for 300 ms → LOOK_BACK. Face lost > 500 ms also counts as away. | — |
| `GAZE` | The gaze direction label changes and is stable for 250 ms → emit with the label. | 300 ms |
| `EXPRESSION` | The stable expression changes → detail `NEUTRAL → HAPPY`. | — |
| `SMILE`, `MOUTH_OPEN`, `BROW_RAISE`, `FROWN`, `KISS`, `PUFF` | Rising edge of each metric with hysteresis (on 0.5 / off 0.3; KISS on 0.6 / off 0.4; PUFF on 0.4 / off 0.25). | 600 ms each |
| `TALKING_START` / `TALKING_STOP` | jawOpen crosses 0.15 (either direction) ≥ 4 times in the last 1.5 s → talking; no crossing for 1 s → stop. | — |

### 6.1 Two-faces mode (`funny.js`)
- When 2 faces are detected for ≥ 10 consecutive frames → **enter two-face mode**; exit after 1 face for ≥ 10 frames. Emit `TWO_FACES 🕵️` / `SOLO_AGAIN`.
- While in this mode: **pause** face metrics, events, and playgrounds (freeze the panel values, grey them out). Draw on **both** faces:
  - **Googly eyes:** a white circle over each eye (radius = 0.9 × eye width), black pupil with spring physics (`pupil velocity += (target − pupil) * 0.2 + gravity`, damping 0.85, clamped inside the white) so they wobble when the head moves.
  - **Cartoon mustache:** a dark curly shape (two mirrored bezier curves) between nose 1 and upper lip 13, scaled to the mouth width and rotated by the roll angle.
- A big centered banner (pulsing): "🕵️ Two faces detected!" and below it one random line, changing every 4 s, from:
  - "This lab is a one-person show."
  - "Plot twist: there's an impostor among us."
  - "I can only handle one face at a time. I'm a lab, not a crowd."
  - "Please decide who's the main character."
  - "Face #2, kindly step out of frame. 🚪"

---

## 7. Hands (`hands.js`)
Create `class HandPipeline` with `process(result, now, video, settings)` → `{ Left, Right }`. Copy the `processResult` logic from `js/main.js` exactly (handedness swap, dedupe, smoothing with `createLandmarkFilters`/`smoothLandmarks`, `analyzeHand`). Pass this page's `toScreen` from `view.js`. Run `EventEngine` from `../events.js` for the hand events (swipes, pinch-click, hold, two-hand, etc.) and re-tag its events with `source` = the hand label.
- The hand lab's `../config.js` thresholds apply unchanged.
- **Drawing:** a simple skeleton (white lines at 0.8 alpha, width 2, fingertip dots in the hand lab's finger colors) plus a pill label `Right · ✌️ PEACE`. Use the 21-point connections (copy the list).

---

## 8. Combos (`combos.js`)

| Combo | Emoji | Rule | Cooldown |
|---|---|---|---|
| `SHHH` | 🤫 | A hand with stable pose POINT whose index tip (8) is within `0.6 × mouth width` of the mouth center (midpoint of 13 and 14), in pixel space, for ≥ 300 ms. | 1500 ms |
| `THINKING` | 🤔 | A hand with pose FIST or POINT or L_SHAPE whose palm center or index tip is within `0.8 × face width` below or at the chin (152), held ≥ 600 ms. | 2000 ms |
| `FACEPALM` | 🤦 | An OPEN_PALM hand's palm center is inside the last known face bounding box for ≥ 300 ms (the face may be lost due to occlusion; use the last box from ≤ 1 s ago). | 2000 ms |
| `APPROVED` | 😁👍 | Expression HAPPY and any hand THUMBS_UP at the same time for ≥ 300 ms. | 2000 ms |
| `WINK_PINCH` | 😉🤏 | A PINCH_CLICK hand event within 500 ms after a WINK event. | 1000 ms |

**Attention gate** (setting, default OFF): when ON and `attention === false` (looking away or no face), hand events are **not** emitted to the log as normal. Instead, log one muted line `ignored: not looking` at most every 2 s, and the hand pill label shows a 🙈.

---

## 9. Gaze calibration (`calibration.js`)
- Start with the button **"Calibrate gaze"** or key **C**. A full-screen dark overlay shows the instruction "Keep your head still and follow the dot with your eyes".
- **9 dots** at x, y ∈ {10%, 50%, 90%} of the **full window**, in order: row by row. For each dot: grow-in animation, 800 ms settle (ignore samples), then collect samples for 1000 ms. Each sample is the feature vector `f = [gx, gy, yaw/30, pitch/30, 1]` (raw unclamped gx and gy before gain clamping are fine).
- **Fit** two ridge regressions (λ = 1e-3) for `screenX = w_x · f` and `screenY = w_y · f` (normalized 0..1): solve the 5×5 normal equations `(FᵀF + λI) w = Fᵀy` with Gaussian elimination.
- Save `{w_x, w_y}` in `localStorage["faceLab.gazeCalib"]` and load it on startup. Esc cancels. A face lost for > 1 s during calibration aborts it with a message.
- **After calibration:** draw a **gaze cursor** (a soft 40 px translucent circle, One Euro smoothed with min cutoff 0.5) and **highlight the 3×3 screen region** it falls in (faint white rectangle). The panel shows "calibrated ✓" and the current region (e.g. `top-left`). Button "Clear calibration". Add the note: "Webcam gaze is coarse: expect region-level accuracy."
- If not calibrated, show only the direction label (§5.4).

---

## 10. Playgrounds
A mode selector in settings: **Off / Puppet / Face mouse** (keys **0 / 1 / 2**). Default: Puppet.

### 10.1 Puppet (`puppet.js`)
A 2D cartoon face drawn in a rounded card (300 × 340, bottom-left of the stage, 20 px margin, translucent dark background). Everything is driven by the current metrics, with an EMA (0.5) per value for smoothness.
- **Head:** a yellow (`#ffd166`) circle with a dark outline. The whole face rotates by `roll`. The features shift by `yaw` (±25 px at ±30°) and `pitch` (±18 px).
- **Eyes:** white ellipses. Height scale = `openness` (closed → a thin line). `eyeWide` makes them 25% bigger. Pupils move by gaze (`gx`, `gy`) inside the white.
- **Brows:** thick dark strokes. They go up by `browRaise × 18 px` and tilt inward by `browDown × 20°` (angry look).
- **Mouth:** width = base × (1 + 0.4·smile − 0.5·pucker); open height = `jawOpen × 50 px`; corner curve = `(smile − frown) × 20 px` (positive = up). When pucker > 0.5, draw a small "o" with lips. The inside of an open mouth is dark red.
- **Cheeks:** pink blush circles; their radius grows with `cheekPuff` (and they puff out sideways).
- **Expression emoji** in the card corner. If hands are on, show the emoji of each hand's current pose floating at the card's sides (left hand → left side).
- **Blink sync:** eyes close independently (wink works on the puppet too).
- In two-face mode the puppet shows a 😵 face.

### 10.2 Face mouse (`faceMouse.js`)
- **Cursor:** on entering the mode (or pressing **Z**), store the nose tip (1) position in mirrored normalized space as `neutral`. `cursor = center + (nose − neutral) * gain`, where center = the stage's middle (excluding the panel) and `gain = FACE_CONFIG.faceMouse.gain = 4.0` (in screen-fraction units, so small head moves cover the screen). One Euro smoothing (minCutoff 0.8, beta 0.3). Clamp to the stage.
- **Click methods** (all active):
  1. **Mouth open:** jawOpen rises above 0.5 (re-arm below 0.3).
  2. **Long blink** (LONG_BLINK event).
  3. **Dwell:** hover a target for 1200 ms; an arc fills around the cursor while dwelling.
  4. If hands are on: **PINCH_CLICK** from either hand.
- **Targets:** 5 circles (radius 36 px) at random positions in the stage (avoid the panel and the puppet card). Hover = glow. A click on a hovered target pops it: 12 small circles burst outward and fade over 400 ms. Then a new target spawns elsewhere.
- **HUD** (top-left of the stage): `score`, `avg time per target`, `last click: mouth|blink|dwell|pinch`.
- Log `CLICK <method>` events.

---

## 11. Canvas drawing (`view.js`), in order
1. The mirrored video, then `rgba(0,0,0,0.15)` on top.
2. **Face mesh tesselation** (toggle, default OFF, key **M**): lines `rgba(255,255,255,0.10)` width 0.5.
3. **Contours** (default ON):
   - face oval `rgba(255,255,255,0.5)`
   - eyes `#22d3ee`
   - brows `#fbbf24`
   - lips `#f472b6`
   - all width 1.5, using the FaceLandmarker connection constants
4. **Irises:** a green (`#34d399`) circle at each iris center, with radius = iris half-width.
5. **Gaze arrows:** from each iris center, an arrow of length `40 px × (gx, gy)`.
6. **Head axes** (toggle, default ON): from the nose tip, a red line for yaw `(sin(yaw)·60, 0)`, a green line for pitch `(0, −sin(pitch)·60)`, and a small roll arc.
7. **Face label pill** above the forehead (10): `😀 HAPPY · ≈52 cm · 👀 CENTER` (a 🙈 instead of 👀 when not attentive).
8. **Hands** (if on): skeletons and pills (§7).
9. Playground (puppet card / face mouse cursor, targets and HUD).
10. Calibration overlay or gaze cursor and region highlight.
11. Two-face mode drawings and banner (on top of everything).
12. Debug (key **D**): draw the indices of the key landmarks from §5 (not all 478).

## 12. Side panel (`panel.js`)
Reuse the hand lab's CSS classes from `styles.css` (`.panel`, `.sec`, `.sec-title`, `.kv`, `.meter .bar`, `.chip`, `.badge`, `.log-list`, `.log-entry`, `.setting`, …). Build the DOM once; update it at ≤ 15 Hz. Sections:
1. **Status:** face model (state, delegate, ms); hand model (state, ms, or "off"); render FPS; faces detected (shows "2 — 🕵️ mode" in two-face mode).
2. **Head:**
   - yaw, pitch and roll as **centered** bars (−45..+45°, filling from the middle)
   - numeric degrees
   - distance ≈ cm
   - attention ✓ / 🙈
3. **Eyes:**
   - L and R openness meters with the EAR numbers
   - squint and wide meters
   - blink count and blinks/min
   - a gaze label plus a mini **gaze box** (120 × 70 px, a dot at (gx, gy))
   - calibration status with Calibrate / Clear buttons
4. **Mouth & brows:** meters for jawOpen, smile, frown, pucker, funnel, cheekPuff, browRaise, browDown, sneer, lipPress; mouth aspect number; a talking chip.
5. **Expression:** big emoji and name, "stable for 1.2s", plus the heuristic note.
6. **Hands:** when on, one compact row per hand: pose emoji and name, finger count, a pinch chip. "off" when disabled.
7. **All 52 blendshapes:** bars sorted by score, descending; top 12 shown, with a "show all" toggle; names in monospace with small font. Re-sort at most 4×/s, so rows don't jump constantly.
8. **Event log:** the same format as the hand lab. The source column colors: Face = `#a78bfa`, Right = cyan, Left = magenta, Both = amber, Combo = `#f472b6`. Toast for the newest event (combo toasts bigger with their emoji).
9. **Settings:**
   - Hands on/off (key **K**; toggling ON lazy-loads the hand model if needed)
   - Mesh (M), Contours, Irises, Head axes
   - Smoothing
   - Swap face L/R blendshapes
   - Attention gate
   - Playground mode (0/1/2)
   - Zero head pose (Z)
   - Calibrate gaze (C)
   - Debug (D)
   - Hide panel (H)

## 13. Navigation
- In `face.html`, a small fixed pill link, top-left: `← Hand lab` → `index.html`.
- In `index.html`, add a small fixed pill link, top-left: `Face lab →` → `face.html` (pure HTML + inline style; no JS or CSS file changes).

## 14. Done when
- [ ] `http://localhost:8000/face.html` shows the mirrored webcam, colored face contours, irises, and the panel
- [ ] Head yaw/pitch/roll, distance, eye openness, gaze label, and mouth/brow meters move sensibly
- [ ] Blink, wink L/R, nod, shake, tilt, look-away, smile, mouth open, brow raise, talking, and expression changes appear in the log
- [ ] Hands are tracked at the same time; combos (🤫 🤔 🤦 😁👍 😉🤏) can fire
- [ ] The puppet mirrors blinks, mouth, brows, and head tilt; the face mouse can pop targets by mouth, long blink, dwell, and pinch
- [ ] 9-dot calibration runs, persists, and drives a gaze cursor and region highlight
- [ ] Two faces → googly eyes, mustaches, and banner; back to normal with one face
- [ ] `index.html` hand lab still works unchanged (apart from the nav link)
- [ ] `node --check` passes on every new JS file; every import matches an export; no console errors
