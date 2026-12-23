# ClipForge

**Broadcast NLE Suite in the browser** — trim video clips, convert to animated GIFs instantaneously with zero WASM wait, compress clips under exact file-size limits, strip or extract audio, and capture full-resolution still frames. Everything runs locally on your device.

**Live Site:** [https://michaelrussell4.github.io/clip-forge/](https://michaelrussell4.github.io/clip-forge/)

## Features

- **Drag & Drop + Instant 5s Demo Clip**
  - Open local MP4, WebM, MOV, or MKV files directly in an always-dark broadcast Program Monitor with resolution, FPS, duration, and file-size metadata.
  - Click **Generate 5s Demo Clip** to render a colorful animated broadcast test pattern with moving SMPTE timecode and bouncing badge via Canvas + `MediaRecorder` (`video/webm`) so you can test every workflow immediately.
- **Dual-Handle Trim Timeline & Frame Controls**
  - Draggable cobalt **In / Out** selection handles over a decoded thumbnail filmstrip.
  - Broadcast amber playhead scrubber, `-1f` / `+1f` frame-step buttons, play/pause loop-selection toggle, keyboard shortcuts (`Space`, `←`/`→`, `I`, `O`, `L`, `M`, `?`).
  - Optional aspect-ratio crop overlay guides (`Original`, `16:9`, `1:1`, `9:16`, `4:5`) applied automatically to GIF, FFmpeg, and frame-grab exports.
- **4 Export Workflows**
  1. **GIF Maker (Instant Offline — `gifenc`):** Pure JS/TS GIF encoding with zero WASM load wait. Adjustable FPS (`5–20`), Max Width (`240–720 px`), Palette Colors (`32–256`), and Loop Forever toggle with live preview.
  2. **Fit Under Target Size (`@ffmpeg/ffmpeg` single-threaded):** Presets for `8 MB` (Discord), `10 MB`, `25 MB` (Email), `50 MB`, or custom MB. Automatically calculates optimal video bitrate, audio budget, and resolution cap via `src/utils/bitrateCalc.ts`. Runs with single-threaded `@ffmpeg/core` — **no `SharedArrayBuffer` or COOP/COEP headers required**.
  3. **Trim / Re-encode / Strip Audio:** Export trimmed segments as MP4 (H.264/AAC), WebM (VP8/Vorbis), fast stream copy, muted video, or extracted MP3 audio.
  4. **Full-Res Frame Grabber:** Capture exact PNG or WebP still frames at the playhead with one-click download or clipboard copy.

## Tech Stack

- Vite 7, React 19, TypeScript 5.8, Tailwind CSS v4, Lucide React
- `gifenc` for instant client-side GIF encoding
- `@ffmpeg/ffmpeg` + `@ffmpeg/util` + single-threaded `@ffmpeg/core` (lazy-loaded on demand from CDN via `toBlobURL`)
- Vitest for unit testing

## Local Development

```bash
npm install
npm run dev
```

### Tests & Production Build

```bash
npm test
npm run build
```

## Notes on FFmpeg

FFmpeg WASM (~32 MB single-threaded core) is lazy-loaded only when you trigger a **Fit Size** or **Trim** export. Instant **GIF Maker** and **Frame Grabber** work immediately with zero network download.
