// Tool panels (Photos, Layout, Size, Style, Background, Text, Stickers, Adjust, Shape)
import { $, el, clamp, uid, confirmDialog } from './util.js';
import { presetsFor, autoGrid, computeGrid } from './layouts.js';
import { SHAPES, FILTERS, shapePath, clampView } from './render.js';
import { getPreview, isBroken } from './photos.js';
import {
  getP, getSel, commit, requestDraw, refreshUI, setPanelTitle, pickPhotos, isUsed, removePhoto,
  applyLayout, setMode, setSize, addOverlay, addFreeItem, select, invalidateBg, openPanel, selectedPhoto, doAction, getViewTarget
} from './editor.js';

const TITLES = {
  photos: 'Photos', layout: 'Layout', size: 'Canvas Size', style: 'Style, Border & Shadow', bg: 'Background',
  text: 'Text', sticker: 'Stickers', edit: 'Adjust Photo', shape: 'Photo Shape', imgsize: 'Image Size'
};

export const SIZES = [
  { key: 'square', label: 'Facebook post 1:1', W: 2048, H: 2048 },
  { key: 'portrait', label: 'Portrait 4:5', W: 1638, H: 2048 },
  { key: 'story', label: 'Story 9:16', W: 1440, H: 2560 },
  { key: 'wide', label: 'Wide 16:9', W: 2560, H: 1440 },
  { key: 'a4p', label: 'A4 print (portrait)', W: 2480, H: 3508 },
  { key: 'a4l', label: 'A4 print (landscape)', W: 3508, H: 2480 },
  { key: 'photo46', label: 'Photo 4×6 (portrait)', W: 1200, H: 1800 }
];

const COLORS = ['#ffffff', '#000000', '#f4f2f8', '#fde68a', '#fecaca', '#fbcfe8', '#ddd6fe', '#bfdbfe', '#bbf7d0', '#7c3aed', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#0ea5e9', '#1e3a8a', '#78350f'];
const EMOJIS = ['❤️', '💖', '💕', '😍', '🥰', '😊', '😂', '😎', '🤩', '🥳', '🎉', '🎂', '🎁', '🎈', '🌸', '🌹', '🌻', '🌺', '🍀', '🌈', '☀️', '🌙', '⭐', '✨', '🔥', '💯', '👍', '👏', '🙏', '💪', '👑', '💍', '🕌', '🌟', '🏠', '✈️', '🚗', '📸', '🎵', '⚽', '🏏', '🐱', '🐶', '🦋', '🍕', '☕', '🍰', '📚', '🎓', '💐', '🤲', '😇', '😘'];

let layoutCount = null;

export function renderPanel(name) {
  const P = getP();
  if (!P) return;
  setPanelTitle(TITLES[name] || '');
  const body = $('#panelBody');
  const scroll = body.scrollTop;
  body.innerHTML = '';
  const f = { photos, layout, size, style, bg, text, sticker, edit, shape, imgsize }[name];
  if (f) f(body, P);
  body.scrollTop = scroll;
}

// ---------- small building blocks ----------
function slider(label, value, min, max, step, onInput, fmt = (v) => v) {
  const val = el('span', { class: 'val' }, fmt(value));
  const inp = el('input', { type: 'range', min, max, step, value });
  inp.addEventListener('input', () => { val.textContent = fmt(+inp.value); onInput(+inp.value); requestDraw(); });
  inp.addEventListener('change', () => commit());
  return el('div', { class: 'row' }, el('label', {}, label), inp, val);
}
function colorRow(label, value, onPick) {
  const pick = el('input', { type: 'color', value: toHex(value) });
  pick.addEventListener('input', () => { onPick(pick.value); requestDraw(); });
  pick.addEventListener('change', () => commit());
  const sw = el('div', { class: 'swatches' });
  for (const c of COLORS) {
    sw.append(el('button', {
      class: 'swatch' + (c.toLowerCase() === String(value).toLowerCase() ? ' on' : ''), style: `background:${c}`, title: c,
      onclick: () => { onPick(c); commit(); refreshUI(); }
    }));
  }
  return el('div', {}, el('div', { class: 'row' }, el('label', {}, label), pick), sw);
}
function toHex(c) { return /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#ffffff'; }
function chips(items, current, onPick) {
  const w = el('div', { class: 'chips' });
  for (const it of items) w.append(el('button', { class: 'chip' + (it.value === current ? ' on' : ''), onclick: () => onPick(it.value) }, it.label));
  return w;
}
function seg(items, current, onPick) {
  const w = el('div', { class: 'seg' });
  for (const it of items) w.append(el('button', { class: it.value === current ? 'on' : '', onclick: () => onPick(it.value) }, it.label));
  return w;
}
const title = (t) => el('div', { class: 'field-title' }, t);
const hint = (t) => el('p', { class: 'hint' }, t);
const btn = (label, onclick, cls = '') => el('button', { class: 'btn ' + cls, onclick }, label);

function trayItem(ph, onClick, onRemove, used) {
  const img = getPreview(ph.id);
  const item = el('div', {
    class: 'tray-item' + (used ? ' used' : '') + (isBroken(ph.id) ? ' err' : ''),
    style: img ? `background-image:url(${img.src})` : '', onclick: onClick
  }, isBroken(ph.id) ? 'Failed' : null);
  if (onRemove) item.append(el('button', { class: 'x', title: 'Remove', onclick: (e) => { e.stopPropagation(); onRemove(); } }, '✕'));
  return item;
}

function shapeIcon(key) {
  const c = el('canvas', { width: 72, height: 72 });
  const x = c.getContext('2d');
  shapePath(x, key, key === 'oval' ? { x: 6, y: 16, w: 60, h: 40 } : key === 'rect' || key === 'rounded' ? { x: 8, y: 8, w: 56, h: 56 } : { x: 6, y: 6, w: 60, h: 60 }, 0);
  x.fillStyle = '#7c3aed';
  x.fill();
  return c;
}

// ---------- Photos ----------
function photos(body, P) {
  body.append(
    el('div', { class: 'row' },
      btn('➕ Add photos', () => pickPhotos(), 'primary grow'),
      P.photos.length > 1 ? btn('▦ Use all', () => { applyLayout(autoGrid(P.photos.length, P.W, P.H), P.photos.map((p) => p.id)); commit(); refreshUI(); }) : null),
    hint('Pick as many photos as you like. On PC you can also drag & drop photos onto the collage. Tap a photo below to put it into the selected box.')
  );
  if (!P.photos.length) { body.append(el('p', { class: 'muted center' }, 'No photos yet.')); return; }
  body.append(title(`All photos (${P.photos.length})`));
  const tray = el('div', { class: 'tray' });
  for (const ph of P.photos) {
    tray.append(trayItem(ph, () => placeOne(P, ph.id), async () => {
      if (await confirmDialog('Remove photo?', 'Remove this photo from the collage?', 'Remove', true)) removePhoto(ph.id);
    }, isUsed(ph.id)));
  }
  body.append(tray);
  body.append(hint('✓ = already in the collage. Long-press (phone) or right-click (PC) a photo in the collage for more options, or hold and drag it onto another photo to swap.'));
}

function placeOne(P, id) {
  const sel = getSel();
  if (P.mode === 'free') {
    if (sel && sel.kind === 'free') { const it = P.free[sel.i]; it.photoId = id; it.px = 0.5; it.py = 0.5; it.zoom = 1; }
    else addFreeItem(id);
  } else {
    let i = sel && sel.kind === 'cell' ? sel.i : P.cells.findIndex((c) => !c.photoId);
    if (i < 0) i = 0;
    Object.assign(P.cells[i], { photoId: id, px: 0.5, py: 0.5, zoom: 1 });
    select({ kind: 'cell', i });
  }
  commit();
  refreshUI();
}

// ---------- Layout ----------
function layoutThumb(preset, aspect) {
  const c = el('canvas', { width: 120, height: 120 });
  const x = c.getContext('2d');
  const W = aspect >= 1 ? 100 : 100 * aspect, H = aspect >= 1 ? 100 / aspect : 100;
  const fake = { W, H, tree: preset.tree, floats: preset.floats, style: { gap: 40 } };
  const geo = computeGrid(fake);
  const s = 1.1, ox = (120 - W * s) / 2, oy = (120 - H * s) / 2;
  x.fillStyle = '#f1edf9';
  x.fillRect(ox, oy, W * s, H * s);
  const shapes = [];
  (function walk(n) { if (n.t === 'l') shapes[n.i] = n.shape; else n.c.forEach(walk); })(preset.tree);
  for (const f of preset.floats) shapes[f.i] = f.shape;
  for (const g of geo.cells) {
    if (!g) continue;
    let b = { x: ox + g.x * s, y: oy + g.y * s, w: g.w * s, h: g.h * s };
    if (shapes[g.i] === 'circle') { const m = Math.min(b.w, b.h); b = { x: b.x + (b.w - m) / 2, y: b.y + (b.h - m) / 2, w: m, h: m }; }
    if (g.float) {
      shapePath(x, shapes[g.i] || 'rect', { x: b.x - 2, y: b.y - 2, w: b.w + 4, h: b.h + 4 }, 3);
      x.fillStyle = '#ffffff'; x.fill();
    }
    shapePath(x, shapes[g.i] || 'rect', b, 3);
    x.fillStyle = g.float ? '#7c3aed' : '#a78bfa';
    x.fill();
  }
  return c;
}

function layout(body, P) {
  body.append(seg([{ label: '▦ Layout', value: 'grid' }, { label: '✥ Freestyle', value: 'free' }], P.mode, (m) => {
    setMode(m); commit(); refreshUI();
  }));
  if (P.mode === 'free') {
    body.append(hint('Freestyle: drag a photo to move it. PC: use the corner handles to resize and the purple dot to rotate, mouse wheel to resize. Phone: pinch with two fingers to resize and rotate.'));
    const unused = P.photos.filter((p) => !isUsed(p.id));
    if (unused.length) body.append(btn(`➕ Add ${unused.length} unused photo(s)`, () => { unused.forEach((p) => addFreeItem(p.id)); commit(); refreshUI(); }));
    return;
  }
  const slots = P.cells.length;
  if (layoutCount == null) layoutCount = clamp(slots, 2, 6);
  body.append(title('Ready-made layouts'));
  body.append(chips([2, 3, 4, 5, 6].map((n) => ({ label: `${n} photos`, value: n })), layoutCount, (n) => { layoutCount = n; refreshUI(); }));
  const grid = el('div', { class: 'layout-grid', style: 'margin-top:10px' });
  for (const pr of presetsFor(layoutCount)) {
    const b = el('button', { title: 'Use this layout', onclick: () => { applyLayout(pr); commit(); refreshUI(); } }, layoutThumb(pr, P.W / P.H));
    grid.append(b);
  }
  body.append(grid);

  body.append(title('Any number of photos'));
  const inp = el('input', { type: 'number', min: 1, max: 500, value: Math.max(P.photos.length, slots), style: 'width:110px' });
  const make = () => {
    const n = clamp(Math.round(+inp.value || 0), 1, 500);
    applyLayout(autoGrid(n, P.W, P.H));
    commit();
    refreshUI();
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') make(); });
  body.append(el('div', { class: 'row' }, inp, btn('▦ Make grid', make, 'primary')));
  body.append(hint('Type any number (10, 12, 15, 50…) and a neat grid is built. Drag the small white handles between photos to make a photo bigger or smaller.'));
}

// ---------- Size ----------
function size(body, P) {
  const list = el('div', { class: 'menu-list' });
  for (const s of SIZES) {
    list.append(el('button', {
      class: P.sizeKey === s.key ? 'on' : '', style: P.sizeKey === s.key ? 'background:var(--accent-soft);color:var(--accent);font-weight:700' : '',
      onclick: () => { setSize(s.W, s.H, s.key); commit(); refreshUI(); }
    }, `${s.label}  ·  ${s.W}×${s.H}`));
  }
  body.append(list);
  body.append(title('Custom size (pixels)'));
  const w = el('input', { type: 'number', min: 200, max: 8000, value: P.W, style: 'width:100px' });
  const h = el('input', { type: 'number', min: 200, max: 8000, value: P.H, style: 'width:100px' });
  body.append(el('div', { class: 'row' }, w, '×', h, btn('Apply', () => {
    setSize(clamp(+w.value || 2048, 200, 8000), clamp(+h.value || 2048, 200, 8000), 'custom'); commit(); refreshUI();
  }, 'primary')));
}

// ---------- Style ----------
function style(body, P) {
  const st = P.style;
  body.append(slider('Spacing', st.gap, 0, 60, 1, (v) => { st.gap = v; }));
  body.append(slider('Corners', st.radius, 0, 100, 1, (v) => { st.radius = v; }));
  body.append(slider('Border', st.border, 0, 40, 1, (v) => { st.border = v; }));
  body.append(colorRow('Border colour', st.borderColor, (c) => { st.borderColor = c; }));
  body.append(slider('Shadow', st.shadow, 0, 100, 1, (v) => { st.shadow = v; }));
  body.append(title('Shape for all photos'));
  body.append(shapeGrid(null, (key) => setAllShapes(P, key)));
}

function setAllShapes(P, key) {
  P.cells.forEach((c) => { c.shape = key; });
  P.free.forEach((it) => { it.shape = key; });
  commit();
  refreshUI();
}

function shapeGrid(current, onPick) {
  const g = el('div', { class: 'shape-grid' });
  for (const s of SHAPES) g.append(el('button', { class: s.key === current ? 'on' : '', onclick: () => onPick(s.key) }, shapeIcon(s.key), s.label));
  return g;
}

// ---------- Shape (selected photo) ----------
function shape(body, P) {
  const sel = getSel();
  const obj = sel && sel.kind === 'cell' ? P.cells[sel.i] : sel && sel.kind === 'free' ? P.free[sel.i] : null;
  if (!obj) { body.append(hint('Tap a photo in the collage first, then choose its shape.')); return; }
  body.append(hint('Each photo can have its own shape. You can still drag and zoom the photo inside the shape.'));
  body.append(shapeGrid(obj.shape || 'rect', (key) => { obj.shape = key; commit(); refreshUI(); }));
  body.append(el('div', { class: 'row' }, btn('Use this shape for all photos', () => setAllShapes(P, obj.shape || 'rect'))));
}

// ---------- Background ----------
function bg(body, P) {
  const b = P.bg;
  body.append(seg([{ label: 'Colour', value: 'color' }, { label: 'Gradient', value: 'gradient' }], b.type, (t) => {
    b.type = t; if (!b.color2) b.color2 = '#7c3aed'; invalidateBg(); commit(); refreshUI();
  }));
  body.append(colorRow(b.type === 'gradient' ? 'Colour 1' : 'Colour', b.color, (c) => { b.color = c; invalidateBg(); }));
  if (b.type === 'gradient') {
    body.append(colorRow('Colour 2', b.color2, (c) => { b.color2 = c; invalidateBg(); }));
    body.append(chips([{ label: '↓', value: 90 }, { label: '↘', value: 45 }, { label: '→', value: 0 }, { label: '↗', value: 315 }, { label: '↙', value: 135 }], b.angle, (a) => { b.angle = a; invalidateBg(); commit(); refreshUI(); }));
  }

  body.append(title('Background photo'));
  const bp = P.bgPhoto;
  if (bp && bp.photoId) {
    body.append(slider('Blur', bp.blur, 0, 100, 1, (v) => { bp.blur = v; invalidateBg(); }));
    body.append(slider('Darken', bp.dim, 0, 80, 1, (v) => { bp.dim = v; invalidateBg(); }));
    body.append(hint('👆 While this panel is open, drag on the collage to move the background photo. Pinch (phone) or mouse wheel (PC) to zoom it.'));
    body.append(el('div', { class: 'row' },
      btn('↺ Reset position', () => { bp.px = 0.5; bp.py = 0.5; bp.zoom = 1; invalidateBg(); commit(); refreshUI(); }),
      btn('✖ Turn off', () => { P.bgPhoto = null; invalidateBg(); commit(); refreshUI(); }, 'danger')));
    body.append(title('Change background photo'));
  } else {
    body.append(hint('Choose any photo to show behind the whole collage. You can blur and darken it so the collage stands out.'));
  }
  const setBg = (id) => {
    const old = P.bgPhoto;
    P.bgPhoto = { photoId: id, blur: old ? old.blur : 35, dim: old ? old.dim : 15, px: 0.5, py: 0.5, zoom: 1 };
    invalidateBg(); commit(); refreshUI();
  };
  body.append(el('div', { class: 'row' }, btn('➕ Pick a new photo', () => pickPhotos({ bg: true, single: true }), 'primary')));
  if (P.photos.length) {
    const tray = el('div', { class: 'tray' });
    for (const ph of P.photos) tray.append(trayItem(ph, () => setBg(ph.id), null, bp && bp.photoId === ph.id));
    body.append(tray);
  }
}

// ---------- Text ----------
function todayEn() { return new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); }
function todayBn() { try { return new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { return todayEn(); } }

function newText(P, text) {
  const m = Math.min(P.W, P.H);
  return { id: uid(), type: 'text', text, x: P.W / 2, y: P.H * 0.85, size: m * 0.07, color: '#ffffff', font: 'sans', bold: true, stroke: true, strokeColor: '#000000', shadow: false, bgBox: false, rot: 0 };
}

function text(body, P) {
  const sel = getSel();
  const o = sel && sel.kind === 'ov' ? P.overlays[sel.i] : null;
  body.append(el('div', { class: 'row' },
    btn('➕ Add text', () => { addOverlay(newText(P, 'Your text')); focusText(); }, 'primary'),
    btn('📅 Date', () => addOverlay(newText(P, todayEn()))),
    btn('📅 তারিখ', () => addOverlay(newText(P, todayBn())))));
  if (!o) {
    body.append(hint('You can type Bangla or English. Tap a text on the collage to edit it, drag it to move. Use the corner handles or two fingers to resize and rotate.'));
    return;
  }
  const m = Math.min(P.W, P.H);
  if (o.type === 'text') {
    const ta = el('textarea', { id: 'textEdit', placeholder: 'Type here… (Bangla or English)' });
    ta.value = o.text;
    ta.addEventListener('input', () => { o.text = ta.value; requestDraw(); });
    ta.addEventListener('change', () => commit());
    body.append(title('Edit selected text'), ta);
  } else body.append(title('Selected sticker'));
  body.append(slider('Size', Math.round((o.size / m) * 100), 1, 50, 1, (v) => { o.size = (v / 100) * m; }));
  if (o.type === 'text') {
    body.append(colorRow('Colour', o.color, (c) => { o.color = c; }));
    body.append(title('Font'));
    body.append(chips([{ label: 'Normal', value: 'sans' }, { label: 'Serif', value: 'serif' }, { label: 'Handwriting', value: 'hand' }, { label: 'Heavy', value: 'display' }], o.font, (v) => { o.font = v; commit(); refreshUI(); }));
    body.append(title('Effects'));
    body.append(chips([
      { label: 'Bold', value: 'bold' }, { label: 'Outline', value: 'stroke' }, { label: 'Shadow', value: 'shadow' }, { label: 'Box behind', value: 'bgBox' }
    ].map((x) => ({ ...x, label: (o[x.value] ? '✓ ' : '') + x.label })), null, (v) => { o[v] = !o[v]; commit(); refreshUI(); }));
    if (o.stroke) body.append(colorRow('Outline colour', o.strokeColor, (c) => { o.strokeColor = c; }));
    if (o.bgBox) body.append(colorRow('Box colour', o.bgColor || '#000000', (c) => { o.bgColor = c; }));
  }
  body.append(el('div', { class: 'row' },
    btn('↺ Straighten', () => { o.rot = 0; commit(); refreshUI(); }),
    btn('🗑️ Delete', () => doAction('delete'), 'danger')));
}
function focusText() { setTimeout(() => { const t = $('#textEdit'); if (t) { t.focus(); t.select(); } }, 50); }

// ---------- Stickers ----------
function sticker(body, P) {
  body.append(hint('Tap a sticker to add it. Drag to move; corner handles or two fingers to resize and rotate.'));
  const g = el('div', { class: 'emoji-grid' });
  const m = Math.min(P.W, P.H);
  for (const e of EMOJIS) {
    g.append(el('button', {
      onclick: () => addOverlay({ id: uid(), type: 'sticker', text: e, x: P.W / 2, y: P.H / 2, size: m * 0.14, rot: 0 })
    }, e));
  }
  body.append(g);
}

// ---------- Adjust photo ----------
function edit(body, P) {
  const ph = selectedPhoto();
  if (!ph) { body.append(hint('Tap a photo in the collage first.')); return; }
  const pct = (v) => Math.round(v * 100) + '%';
  body.append(slider('Brightness', ph.bright ?? 1, 0.4, 1.6, 0.01, (v) => { ph.bright = v; }, pct));
  body.append(slider('Contrast', ph.contrast ?? 1, 0.4, 1.6, 0.01, (v) => { ph.contrast = v; }, pct));
  body.append(slider('Colour', ph.sat ?? 1, 0, 2, 0.01, (v) => { ph.sat = v; }, pct));
  body.append(title('Filter'));
  body.append(chips(FILTERS.map((f) => ({ label: f.label, value: f.key })), ph.filter || 'none', (v) => { ph.filter = v; commit(); refreshUI(); }));
  body.append(title('Rotate, flip & crop'));
  const rotate = (d) => {
    ph.rot = (((ph.rot || 0) + d) % 360 + 360) % 360;
    // rotating swaps the crop axes
    const c = ph.crop;
    ph.crop = d > 0 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w };
    for (const it of P.free) if (it.photoId === ph.id) [it.w, it.h] = [it.h, it.w];
    for (const c2 of P.cells) if (c2.photoId === ph.id) { c2.px = 0.5; c2.py = 0.5; }
    invalidateBg(); commit(); refreshUI();
  };
  body.append(el('div', { class: 'row' },
    btn('⟲ Left', () => rotate(-90)), btn('⟳ Right', () => rotate(90)),
    btn('⇋ Flip', () => { ph.flipX = !ph.flipX; invalidateBg(); commit(); refreshUI(); }),
    btn('⇅ Flip', () => { ph.flipY = !ph.flipY; invalidateBg(); commit(); refreshUI(); }),
    btn('✂️ Crop', () => doAction('crop'))));
  body.append(el('div', { class: 'row' },
    btn('↺ Reset all edits', () => {
      Object.assign(ph, { bright: 1, contrast: 1, sat: 1, filter: 'none', flipX: false, flipY: false, crop: { x: 0, y: 0, w: 1, h: 1 } });
      if (ph.rot) rotate(-ph.rot); else { commit(); refreshUI(); }
    }),
    btn('⬟ Shape', () => openPanel('shape'))));
  body.append(hint('Tip: drag the photo inside its box to choose which part shows; pinch or use the mouse wheel to zoom inside the box.'));
}

// ---------- Image size inside the box ----------
function imgsize(body, P) {
  const vt = getViewTarget();
  if (!vt || !vt.ph) { body.append(hint('Tap a photo in the collage first.')); return; }
  const v = vt.view;
  const fix = () => clampView(vt.ph, vt.box, v);
  body.append(seg([{ label: '⛶ Fill (covers the box)', value: 'fill' }, { label: '▣ Fit (whole photo)', value: 'fit' }], v.fit === 'fit' ? 'fit' : 'fill', (m) => {
    v.fit = m; v.zoom = 1; v.px = 0.5; v.py = 0.5; commit(); refreshUI();
  }));
  body.append(slider('Zoom', Math.round((v.zoom || 1) * 100), 10, 500, 1, (val) => { v.zoom = val / 100; fix(); }, (x) => x + '%'));
  body.append(title('Empty space (when the photo is smaller than the box)'));
  const pad = v.pad || 'blur';
  body.append(chips([
    { label: 'Blurred photo', value: 'blur' }, { label: 'White', value: 'white' }, { label: 'Black', value: 'black' }, { label: 'Custom colour', value: 'color' }
  ], pad, (val) => { v.pad = val; if (val === 'color' && !v.padColor) v.padColor = '#7c3aed'; commit(); refreshUI(); }));
  if (pad === 'color') body.append(colorRow('Colour', v.padColor || '#7c3aed', (c) => { v.padColor = c; }));
  body.append(el('div', { class: 'row' },
    btn('↺ Reset', () => { v.fit = 'fill'; v.zoom = 1; v.px = 0.5; v.py = 0.5; commit(); refreshUI(); })));
  body.append(hint('Drag the photo inside its box to choose which part shows. Zoom with the slider, the mouse wheel (PC) or two fingers (phone).'));
}
