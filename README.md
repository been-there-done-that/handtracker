# Gesture Lab — hand & face tracking in the browser

Webcam hand and face tracking with [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision).
Everything runs locally in the browser; only the MediaPipe library and models are fetched from CDNs.

Plain HTML + CSS + JavaScript ES modules — no framework, no npm install, no build step.

## Pages

| Page | What it does |
|------|--------------|
| `index.html` | **Gesture Lab** — hand skeleton, rule-based poses, swipes/pinch/hold events, grab-and-zoom playground |
| `hands.html` | **Hand Lab** — pinch detection, palm facing, smoothing filter, gesture recorder |
| `right.html` | **Right Hand Tracker** — follows only the right hand |
| `face.html`  | **Face Lab** — face landmarks, blendshapes, gaze calibration, puppet, face mouse, face + hand combos |

## Run it

Requirements: a webcam, a modern Chromium-based browser or Firefox, and Python 3 (only to serve files).

```bash
git clone git@github.com:been-there-done-that/handtracker.git
cd handtracker
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open <http://localhost:8000> and allow camera access. Use the links in the top-left corner
to switch between pages, or open them directly, e.g. <http://localhost:8000/face.html>.

Notes:
- The camera only works on `localhost` or over HTTPS, so open the page through the server — not as a `file://` URL.
- The first load downloads the MediaPipe models (a few MB); later loads are cached.
- Any static file server works (`npx serve`, `caddy file-server`, etc.).

## Tests

Unit tests for the pure hand-tracking math (pinch, facing, filter) use Node's built-in test runner (Node 18+):

```bash
node --test test/
```

## Project layout

```
index.html, styles.css     Gesture Lab
hands.html, hands.css      Hand Lab
right.html                 Right Hand Tracker
face.html, face.css        Face Lab
js/                        Gesture Lab modules (tracker, gestures, events, ui, playground, …)
js/hands/                  Hand Lab modules
js/right/                  Right Hand Tracker modules
js/face/                   Face Lab modules
test/                      Node unit tests
SPEC.md, FACE_SPEC.md      Design specs
```

All tunable thresholds live in the `config.js` file of each module folder.
