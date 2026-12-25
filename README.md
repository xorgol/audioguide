# E-MUSE Audioguide & Studio

An interactive, browser-based multimedia audioguide player and multitrack timeline editor built with zero-build static HTML/JS.

- **Live Player:** https://xorgol.github.io/audioguide/
- **Live Studio Editor:** https://xorgol.github.io/audioguide/editor.html

## Features

### Player (`index.html` + `player.js`)
- **Synced Visual Storytelling:** Animates zoom, pan, blur/grayscale focus effects, and multiple simultaneous SVG annotations (circles, pointers, polygons) in sync with audio playback.
- **Multi-Media Timeline:** Switches seamlessly between background images, synced videos, and interactive 3D models (`.glb` / `.gltf` via `<model-viewer>`, including camera-orbit keyframes).
- **Subtitles & Interactive Transcript:** Displays word-level synced subtitles or a clickable transcript (`timing.json` / `.vtt`), plus timed text overlays (`textCues`).
- **Accessible Audio Controls (`player.js`):** Lightweight, dependency-free player with play/pause, `-10s` / `+10s`, playback speed (`0.75x`–`2x`), seek slider, and `Space` play/pause shortcut.
- **Flexible Loading:** Loads `audioguide.json` (or `?project=<url>`, `#project=<base64>`, or embedded `window.__EMBEDDED_PROJECT__`), and falls back to `annotations.json` + `timing.json` + `carmignano.png` + `demo.mp3`. `timing.json` is only used with the `demo.mp3` narration; for other recordings, import captions in the editor.

### Audioguide Studio (`editor.html`)
- **Multitrack Timeline:**
  - Individual rows for **Media** (`M1`, `M2`, …), **Audio** (`A1`, `A2`, …), **Text** (`T1`, `T2`, …), and **FX / Annotations** (`FX1`, `FX2`, …).
  - The narration (`Script`) and FX rows come first, so they stay in view above the other tracks.
  - Drag `⋮⋮` track handles up or down to change layering order (top track has highest priority). The first audio track is the main narration: it always starts at 0 and must be an audio file.
  - Drag clips to move, drag right edges to resize, scrub the ruler to preview at any timestamp, and snap to the playhead or adjacent edges (hold `Shift` to bypass snapping).
- **Annotate Tab:**
  - Create multiple simultaneous annotation layers (`+ Layer`).
  - **Circle:** Click and drag on the artwork to set center and radius; drag the rim to resize.
  - **Polygon:** Click to add vertices, drag handles directly to reposition, double-click a handle to delete it.
  - **Pointer & Zoom Only:** Place minimal pointers or pan/zoom/blur/grayscale transitions.
  - **3D Camera Keyframes:** Capture `<model-viewer>` camera orbit and target (`Capture 3D Camera Orbit`).
- **Script Tab (written narration):**
  - Write or paste narration: each paragraph becomes a clip on the timeline with its own subtitles, shown in the preview.
  - Each clip is spoken by the device voice, by a microphone recording made for it, or by nobody yet (subtitles only). No main recording is needed.
  - The transcript of a recording (imported `.vtt` / `timing.json`) appears as clips too. Moving, deleting or re-voicing one cuts the recording into clips, after asking.
  - Drag clips to rearrange them; those in the way are pushed along. Split a clip at the playhead.
- **Info Tab:** Edit `title`, `artist`, `language`, and `description` (synced live to the player).
- **Media Tab:** Add timed `Image`, `Video`, or `3D Model` cues via URL or local file upload (automatically normalizes GitHub `blob` and Dropbox share links).
- **Audio Tab:** Layer multiple audio sources, record voiceover directly from your microphone (`Record Mic`), synthesize speech on the timeline (`Voice Synth` via Web Speech API), or mix tracks into a downloadable `.wav` (`Mix WAV`).
- **Text Tab:** Add timed text overlays such as titles.
- **Demo Project:** Opens on the first visit; `Load Demo` brings it back at any time, and `New` starts empty.
- **Autosave & Undo/Redo:** Automatically saves every edit to `localStorage` (uploaded files and recordings go to IndexedDB) with a 50-step undo/redo history.

## Keyboard Shortcuts (`editor.html`)

| Shortcut | Action |
| --- | --- |
| `Space` | Play / Pause |
| `Ctrl/Cmd + Z` | Undo |
| `Ctrl/Cmd + Y` or `Ctrl/Cmd + Shift + Z` | Redo |
| `Ctrl/Cmd + C` | Copy selected keyframe |
| `Ctrl/Cmd + X` | Cut selected keyframe |
| `Ctrl/Cmd + V` | Paste keyframe at playhead |
| `Alt + Drag` (keyframe on timeline) | Duplicate and move keyframe |
| `Shift + Drag` (on timeline) | Disable timeline snapping |

## Exporting & Publishing

- **Export Project (`audioguide.json`):** Saves metadata, media cues, audio tracks, text cues, timing data, languages, and all annotation layers. Uploaded files are included as Base64 data URLs.
- **Export Annotations (`annotations.json`):** Exports only the annotation keyframes.
- **Publish Link:** Encodes the project into `index.html#project=...`, copies the URL to your clipboard, and opens it in a new tab (best for projects using hosted URLs).
- **Publish HTML Page:** Generates a single `.html` file with the player, the project, uploaded files, and media served alongside the editor built in. Media on other sites, and the `<model-viewer>` library used for 3D models, are still loaded from the web.

## Project Structure

- `index.html` — Audioguide player
- `editor.html` — Multitrack Audioguide Studio editor
- `player.js` — Accessible, zero-dependency audio player module
- `narration.js` — Narration clip logic used by the editor
- `annotations.json` / `timing.json` — Default sample annotations and word-level transcript timing
- `audioguide.json` — Demo project: a guided tour of the features in Italian, English and French
- `demo.mp3` / `demo-en.mp3` / `demo-fr.mp3` — Demo narrations (AI-generated voice); `reference_script.txt` and `demo.vtt` hold the Italian text and captions
- `service-worker.js` — Removes the service worker an earlier version installed, which kept serving old files
- `park-ambience.mp3` — Synthesised wind and birdsong for the demo's extra audio track
- `generate_captions.py` — Helper script for generating captions/timing
- `tests/` — Playwright functional and accessibility (`@axe-core/playwright`) tests

## Local Development & Testing

Serve the directory with any static HTTP server (required for ES modules and `fetch`), for example:

```bash
npx http-server . -p 8181
```

Then open `http://127.0.0.1:8181/` or `http://127.0.0.1:8181/editor.html`.

To run the Playwright test suite:

```bash
npm install
npm test
```
