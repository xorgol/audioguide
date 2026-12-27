# E-MUSE Audioguide & Studio

Make audioguides for artworks in the browser, and give them to visitors as a file, a link, or a tour with QR codes. There is no account and nothing to install, and guides stay in your browser until you publish them. It is static HTML and JavaScript, with no build step.

![A guide playing: the picture is blurred except for the shepherds, circled in yellow, with the subtitle “Another points up at the sky.”](docs/images/player.jpg)

| | |
| --- | --- |
| **Start here** | https://xorgol.github.io/audioguide/ |
| **Tutorial** | [Your first audioguide, step by step](docs/tutorial.md) |
| **Editor** | https://xorgol.github.io/audioguide/editor.html |
| **Tour maker** | https://xorgol.github.io/audioguide/tour.html |
| **Example guides** | [*The Ducal Garden*, a tour of the features](https://xorgol.github.io/audioguide/player.html) and the [*Adoration of the Shepherds*](https://xorgol.github.io/audioguide/player.html?project=shepherds/audioguide.json) |

**Contents:** [Your first guide](#your-first-guide) · [Features](#features) · [Exporting and publishing](#exporting--publishing) · [Making a tour](#making-a-tour) · [Natural voices](#natural-voices-and-translation-studiopy) · [Shortcuts](#keyboard-shortcuts-editorhtml) · [Accessibility](#accessibility) · [Project structure](#project-structure) · [Development](#local-development--testing)

## Your First Guide

![The editor: the painting on the left, the text of each part on the right](docs/images/write.jpg)

1. Open the editor and add a **picture** of the artwork.
2. **Write** what you would say in front of it. Each paragraph becomes a part, read by a voice of the visitor's device unless you choose another or record your own.
3. Press **Point at it** on a part, then tap what it is about on the picture.
4. **Listen**, and correct what does not sound right.
5. **Publish**: download the guide as one file, copy a link to it, or add it to a tour.

The [tutorial](docs/tutorial.md) goes through all of it with a real painting, up to the QR codes on the wall.

`My guides` keeps every guide you make in that browser. Clearing the browser's data deletes them, so keep a downloaded copy of anything important.

## Features

### Player (`player.html` + `player.js`)
- **Synced Visual Storytelling:** Animates zoom, pan, blur/grayscale focus effects, and multiple simultaneous SVG annotations (circles, pointers, polygons) in sync with audio playback.
- **Multi-Media Timeline:** Switches seamlessly between background images, synced videos, and interactive 3D models (`.glb` / `.gltf` via `<model-viewer>`, including camera-orbit keyframes).
- **Subtitles & Interactive Transcript:** Displays word-level synced subtitles or a clickable transcript (`timing.json` / `.vtt`), plus timed text overlays (`textCues`). Subtitles move to the top while they would cover what is highlighted. They show one sentence at a time, or a piece of a long one.
- **Accessible Audio Controls (`player.js`):** Lightweight, dependency-free player with play/pause, `-10s` / `+10s`, playback speed (`0.75x`–`2x`), seek slider, and `Space` play/pause shortcut.
- **Languages:** The visitor can switch between the languages of a guide. The player's own controls are translated too. Where the visitor's browser has a translator (for now mostly Chrome and Edge on computers), it can also translate the guide into a language that is missing. This happens on the visitor's device, is marked as automatic, and can be switched off under `Publish`.
- **Flexible Loading:** Loads `audioguide.json` (or `?project=<url>`, a `#guide=` link made by the editor, an older `#project=` link, or embedded `window.__EMBEDDED_PROJECT__`), and falls back to `annotations.json` + `timing.json` + `carmignano.png` + `demo.mp3`. `timing.json` is only used with the `demo.mp3` narration; for other recordings, import captions in the editor.

### Audioguide Studio (`editor.html`)
Write what you would say in front of the artwork, point at what you mean, and publish it in several languages.

![Pointing at a detail: a circle on the picture, with its size and closeness under the part](docs/images/point.jpg)

- **Five steps:** `Picture`, `Write`, `Point`, `Listen`, `Publish`. The strip at the top shows what is done and what comes next.
- **Picture:** upload one or paste a link. With more than one, choose the part each is shown from.
- **Crop:** cuts away the frame or the wall around a work. What was already pointed at stays in place.
- **What you say:** each paragraph becomes a part, with its own subtitles. One menu chooses who reads the whole guide; any part can also be recorded. `Recorded in a studio, or by someone else?` downloads a numbered script to read from, then takes all the finished files at once: each goes to its part by the number in its name (`03.wav`, or `it-03.wav` in a guide in several languages), without the silence around it, and the subtitles and effects follow. The numbers keep their part, even if you move, add or delete some after downloading the script. The menu lists a few good voices of the device, with the others under `More voices…`; `Try it` reads the first sentence. To cut a part in two, click in its text and press `Split here`: both halves point at the same thing until you change one. A natural voice can only be made again through `studio.py`: elsewhere, a part whose text has changed says that its voice still reads the old one, and so does `Publish`.
- **Point at it:** press it on a part, then tap the picture. Drag outwards for a larger circle. For something long, such as an inscription, choose a box and drag from corner to corner. To compare two details, press `Point at a second spot too` and tap the other one: the view then never goes closer than shows both on the visitor's screen. Then choose how close to go, and whether the rest is blurred or grey. It stays with that part when parts are moved, rewritten or translated. With the keyboard, the arrow keys move the circle, `+` and `-` change its size, and `Enter` finishes.
- **Publish:** downloads the guide as one file, copies a link to it, or adds it to a tour.
- **Languages** and **examples** work the same way in both views, and a guide can go back and forth between them. The view is remembered.
- **Settings** (the button with two sliders at the top; `Settings` on the welcome and tour pages) choose the language of the menus: English, Italian, French, German or Spanish. It starts as the language of the browser, and has nothing to do with the languages of a guide.

#### Advanced view

`Advanced` shows the timeline and every control:

![The advanced view: a timeline with rows for the script, effects, pictures and sounds](docs/images/advanced.jpg)

- **Multitrack Timeline:**
  - Individual rows for **Media** (`M1`, `M2`, …), **Audio** (`A1`, `A2`, …), **Text** (`T1`, `T2`, …), and **FX / Annotations** (`FX1`, `FX2`, …, or their names).
  - The narration (`Script`) and FX rows come first, so they stay in view above the other tracks.
  - Drag `⋮⋮` track handles up or down to change layering order (top track has highest priority). The first audio track is the main narration: it always starts at 0 and must be an audio file.
  - Drag clips to move, drag right edges to resize, scrub the ruler to preview at any timestamp, and snap to the playhead or adjacent edges (hold `Shift` to bypass snapping).
- **Annotate Tab:**
  - `Name of this layer` gives a layer a name of its own, shown in the list and on the timeline.
  - Create multiple simultaneous annotation layers (`+ Layer`).
  - **Circle:** Click and drag on the artwork to set center and radius; drag the rim to resize.
  - **Polygon:** Click to add vertices, drag handles directly to reposition, double-click a handle to delete it.
  - **Pointer & Zoom Only:** Place minimal pointers or pan/zoom/blur/grayscale transitions.
  - **3D Camera Keyframes:** Capture `<model-viewer>` camera orbit and target (`Capture 3D Camera Orbit`).
- **Script Tab (written narration):**
  - Write or paste narration: each paragraph becomes a clip on the timeline with its own subtitles, shown in the preview.
  - Each clip is spoken by a natural voice (see below), by the device voice, by a microphone recording made for it, or by nobody yet (subtitles only). No main recording is needed.
  - The transcript of a recording (imported `.vtt` / `timing.json`) appears as clips too. Moving, deleting or re-voicing one cuts the recording into clips, after asking.
  - Drag clips to rearrange them; those in the way are pushed along. Pictures, zooms, effects and texts go with the sentence they belong to. Split a clip at the playhead.
- **Info Tab:** Edit `title`, `artist`, `language`, and `description` (synced live to the player).
- **Languages (bar at the top):** shows every language version and which one you are editing.
  - `+ Add language` leads through four steps: pick the language, check the translated text next to the original, choose the voice, listen.
  - All languages share the pictures and effects. These go with the sentences, so each language keeps its own pace.
  - When the original changes later, its translations are marked `to update`, and `Update` goes through only the texts that changed.
  - Translation is done by `studio.py` (see below) or by the browser's own translator (desktop Chrome); otherwise type or paste it.
- **Media Tab:** Add timed `Image`, `Video`, or `3D Model` cues via URL or local file upload (Wikipedia/Wikimedia Commons file pages, GitHub `blob` and Dropbox share links work as they are). The last picture stays on screen until another one starts.
- **Audio Tab:** Layer multiple audio sources, record voiceover directly from your microphone (`Record Mic`), add text read by the device voice, with its subtitles (`Voice Synth`; edit it afterwards in the Script tab), or mix tracks into a downloadable `.wav` (`Mix WAV`).
  - **Volume and position over time:** each track has keyframes for its gain (in dB) and, with `Place in space`, for where the sound comes from: drag it around the listener, or type metres to the right, in front and above. Best with headphones. The timeline shows the gain as a line, with keyframes to drag.
  - Without a main recording, the keyframes of track 1 are for the whole written narration. Keyframes go with the sentences, are played by the published page, and are in the WAV mix.
  - Text read by the device voice only takes the volume it starts with. Files on sites that do not allow processing can only get quieter; upload them instead.
- **Text Tab:** Add timed text overlays such as titles.
- **Phones and tablets:** the picture stays on top. In the advanced view the tabs sit at the bottom of the screen, and the timeline folds away.
- **Examples:** The first visit starts with an empty guide and offers two finished ones. `Load a demo`, under `Save, move or open a project`, opens the feature tour at any time, or the *Adoration of the Shepherds* (`shepherds/`), with natural voices in three languages. `My guides › Start a new guide` starts empty.
- **Autosave & Undo/Redo:** Automatically saves every edit to `localStorage` (uploaded files and recordings go to IndexedDB) with a 50-step undo/redo history.

## Natural Voices and Translation (`studio.py`)

Web pages can only use the voices of the visitor's device. To narrate with natural AI voices, run the editor on your own computer:

```bash
uv run studio.py
```

It opens `http://localhost:8750/editor.html`, where **Spoken by** also offers natural voices, and **Give Every Clip This Voice** converts a whole guide. The voices are saved as audio in the project, so every visitor of the exported page hears them. Nothing you write leaves the computer.

- **Needs:** a Mac with Apple silicon and [uv](https://docs.astral.sh/uv/). The voice model ([Qwen3-TTS](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-Base-bf16)) is downloaded the first time. With `ffmpeg` installed the voices are saved as MP3, otherwise as much larger WAV files.
- **Languages:** English, Italian, French, German, Spanish, Portuguese, Russian, Chinese, Japanese and Korean, each with a woman's and a man's voice. The voices are invented, not copies of real people. The samples they follow are in `voices/`; to add one, put a short recording there and describe it in `voices/voices.json`.
- **Translation:** uses a model installed in [Ollama](https://ollama.com), chosen automatically or with `--translator NAME`.
- The local editor keeps its own autosave. To continue a guide from the online editor, use `Export Project` there and `Import Project` here.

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
| Arrow keys (while pointing) | Move the circle or box; with `Shift`, in larger steps |
| `+` / `-` (while pointing) | Change the size of the circle or box |
| `Enter` / `Escape` (while pointing) | Finish / stop pointing |

## Exporting & Publishing

`My guides` keeps every guide made in the browser: start a new one, or open an earlier one, without losing the others. It also opens downloaded `.html` guides and exported projects. Whatever language is open in the editor, what is published starts in the original one.

`Publish` holds the ways to give a guide to visitors; the rest is under `Save, move or open a project`.

- **Export Project (`audioguide.json`):** Saves metadata, media cues, audio tracks, text cues, timing data, languages, and all annotation layers. Uploaded files are included as Base64 data URLs.
  - To continue on another device, open that file there with `Import Project`. On phones, `Export Project` opens the share sheet.
- **Copy Edit Link:** Packs the project into a link that opens in the editor on another device. It holds the project as it was when copied, and has no room for uploaded files, recordings or natural voices: use `Export Project` for those.
- **Export Annotations (`annotations.json`):** Exports only the annotation keyframes.
- **Publish › Copy and open the link:** Compresses the project into `player.html#guide=...`, copies the URL to your clipboard, and opens it in a new tab (best for projects using hosted URLs).
- **Publish › Download the guide:** Generates a single `.html` file with the player, the project, uploaded files, and media served alongside the editor built in. Linked pictures and sounds are copied in too, where their site allows it; `Publish` names those that could not be, which still need a connection. So does the `<model-viewer>` library, used only by guides with 3D models.

## Making a Tour

![A tour on a phone: the welcome page, two moments of a guide, and the transcript in Italian](docs/images/phone.jpg)

`Publish › Add this guide to a tour` opens `tour.html`, which puts several guides together (it also takes downloaded `.html` guides):

- **One website:** a zip file with a welcome page and one folder per guide. Unzip it on any `https` web space. Pictures and sounds that a guide only links to are copied in, where the other site allows it.
- **Short addresses:** each guide has one of its own, made from its title. Changing the order or replacing a guide does not change it, so printed codes stay valid.
- **QR labels:** write the address of the tour, then print a label for each artwork. The codes are made on the device (`qr.js`).
- **For visitors:** the welcome page and the guides open in the language of their device and keep the one they choose. `Download the whole tour` saves all the guides on the phone, to use them without a connection. When there is one, the tour checks `version.txt` first, so a corrected tour is never hidden by a saved one.

![The labels to print, each with its QR code](docs/images/labels.jpg)

**A series of works.** `Start from a list of works` makes a draft guide for each line of a list, in the same language and with a place in the tour:

- links to pictures (those from Wikipedia bring their title, description and credit), plain titles, or a link to a Wikimedia Commons category (as many titles as chosen pictures go together, in the order of the pictures' names)
- rows pasted from a spreadsheet, or a CSV file, whose first row names the columns: Title, Artist, Date, Material, Room, Picture, Credit, About. A picture can be a link or the name of a file chosen together with the list
- pictures from the device

The tour page shows what each work still misses, and which guides changed after they were added. In the editor, `Next work` goes through the series; a new work starts with the voice and the kind of highlight used in the one before. Works that are not published to the tour yet are left out of the website and the labels.

**Translating a series.** `Translate all the works` downloads one spreadsheet (`.xlsx`) with every text of every work and a column for each language: yellow is still to translate, orange changed in the original since. Add the file back, as `.xlsx` or CSV, and each translation goes to its place; a new language is read by the visitor's device until you choose another voice. Rows can be sorted, but the hidden last column has to stay. `Update the changed works in the tour` then brings all of them up to date at once.

The tour is kept in the browser it is made in. `Edit` opens one of its guides in the editor; publishing it to the tour again updates it in place, and `Make another guide` starts the next one.

## Accessibility

The guides are for every visitor, and the editor for every author. Every page can be used with the keyboard alone, names its controls for screen readers, has a visible focus ring, meets the WCAG 2.2 AA contrast for text, and stops gliding for people who ask their device for less motion. What is written in the editor is also shown as subtitles and as a transcript. `npm test` checks the pages with [axe](https://github.com/dequelabs/axe-core) in their main states.

## Look

The pages follow [e-muse.it](https://e-muse.it): black on white, thin lines, square corners, and the DM Sans typeface. What they share is in `brand.css`, with the typeface inside it, so that a downloaded guide or tour looks the same without a connection. Yellow is kept for what a guide points at, and red for recording and deleting. Published guides carry the look, but not the logo.

## Project Structure

- `index.html` — Welcome page. Links to guides made when the player was at this address are sent on to it
- `docs/` — The tutorial and its pictures
- `brand.css` / `fonts/OFL.txt` — The look shared by all the pages, and the licence of the typeface
- `logo.svg` / `favicon.svg` — The E-MUSE logo, for the pages where guides are made
- `player.html` — Audioguide player
- `editor.html` — Multitrack Audioguide Studio editor
- `player.js` — Accessible, zero-dependency audio player module
- `tour.html` / `tour.js` / `qr.js` — Tours: several guides as one website, with QR labels
- `i18n.js` / `ui/` — The language of the menus: one file per language, from English text to translation. To add one, copy a file in `ui/`, translate what is on the right, and add it to the two lists at the top of `i18n.js` and to `stamp.js`. The tests say what is missing
- `shelf.js` — What the pages keep in the browser: the guides and their files
- `series.js` — Reads a list of works, makes a draft guide of each and tells how far each one is
- `crop.js` — Cuts a picture, and moves what was pointed at along
- `translate.js` — The languages of a guide: its texts, what changed since they were translated, adding translations
- `sheet.js` — Writes and reads spreadsheets
- `page.js` — Builds the published page of a guide
- `media.js` — Copies linked pictures into a guide, and finds whom to credit for those from Wikipedia
- `narration.js` — Narration clip logic used by the editor
- `recordings.js` — The recording script, and matching recorded files to their parts
- `sound.js` / `lame/` — Reads sound files, AIFF included, and turns recordings into MP3 with [lamejs](https://github.com/shijinyu/lamejs) (LGPL 3.0, see `lame/README.md`)
- `stamp.js` — Run `npm run stamp` after changing a script or `brand.css`: the pages ask for each by a stamp of its content, so that browsers never mix old and new files after an update
- `studio.py` / `voices/` — Local server for natural voices and translation, and the voice samples it follows
- `annotations.json` / `timing.json` — Default sample annotations and word-level transcript timing
- `audioguide.json` — Demo project: a guided tour of the features in Italian, English and French
- `shepherds/` — Second example, *Adoration of the Shepherds*, in English, Italian and French; `adoration-of-the-shepherds.html` is the same artwork as a published one-file guide
- `annotations-example.json` / `captions-example.vtt` — Sample files for the imports in the editor
- `demo.mp3` / `demo-en.mp3` / `demo-fr.mp3` — Demo narrations (AI-generated voice); `reference_script.txt` and `demo.vtt` hold the Italian text and captions
- `service-worker.js` — Removes the service worker an earlier version installed, which kept serving old files
- `park-ambience.mp3` — Synthesised wind and birdsong for the demo's extra audio track
- `generate_captions.py` — Makes captions and word timing from an Italian recording, with [Whisper](https://github.com/openai/whisper) (`pip install openai-whisper`)
- `tests/` — Playwright functional and accessibility (`@axe-core/playwright`) tests

## Local Development & Testing

Serve the directory with any static HTTP server (required for ES modules and `fetch`), for example:

```bash
npx http-server . -p 8181
```

Then open `http://127.0.0.1:8181/`.

To run the Playwright test suite:

```bash
npm install
npx playwright install chromium
npm test
```

The tests start their own server on port 8181, so stop one already running there. The live site is served by GitHub Pages from the `annotation` branch: pushing to it publishes the change.
