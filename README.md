# Collage Maker

Offline collage maker PWA (HTML/CSS/JavaScript). Photos never leave the device. No CDN, no server, no AI.

## Features
- Unlimited photos (pick or drag & drop), downscaled previews while editing, full size only on export
- Ready-made layouts for 2–6 photos (including circle frames) and an auto grid for any number
- Drag dividers to resize, pan/zoom inside each frame, hold-and-drag to swap photos
- Freestyle mode: move, resize, rotate (handles + mouse wheel on PC, pinch on phone)
- Per-photo shape: square, rounded, circle, oval, heart, star, hexagon
- Per-photo adjust: brightness, contrast, colour, filters, rotate, flip, crop
- Text (Bangla + English), emoji stickers, spacing, corners, border, shadow
- Background colour / gradient / photo with blur, darken, move and zoom
- Size presets (1:1, 4:5, 9:16, 16:9, A4, 4×6) and custom size
- Undo/redo (Ctrl+Z / Ctrl+Y), Delete key, autosave to IndexedDB, project list
- Export JPG/PNG in normal, large or extra-large size; Share on phone

## Updating
Edit the code, commit and push. The service worker is network-first, so installed apps
(PC and Android) pick up the new version the next time they open with internet.
Bumping `VERSION` in `sw.js` also clears the old offline cache.

## Files
- `index.html`, `css/style.css` – screens and design
- `js/app.js` – home screen, Back button, updates
- `js/editor.js` – canvas, gestures, undo/redo, autosave
- `js/panels.js` – tool panels
- `js/render.js` – drawing (shared by preview and export)
- `js/layouts.js`, `js/photos.js`, `js/crop.js`, `js/export.js`, `js/db.js`, `js/util.js`
- `sw.js`, `manifest.webmanifest`, `icons/` – PWA
