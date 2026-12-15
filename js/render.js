// Drawing: shapes, photos, background, text. Same code is used for the screen preview and for export.
import { computeGrid } from './layouts.js';
import { clamp } from './util.js';

export const SHAPES = [
  { key: 'rect', label: 'Square' },
  { key: 'rounded', label: 'Rounded' },
  { key: 'circle', label: 'Circle' },
  { key: 'oval', label: 'Oval' },
  { key: 'heart', label: 'Heart' },
  { key: 'star', label: 'Star' },
  { key: 'hexagon', label: 'Hexagon' }
];

export const FONTS = {
  sans: '"Noto Sans Bengali","Nirmala UI","Segoe UI",Roboto,Arial,sans-serif',
  serif: '"Noto Serif Bengali","Nirmala UI",Georgia,"Times New Roman",serif',
  hand: '"Segoe Script","Brush Script MT","Comic Sans MS","Nirmala UI",cursive',
  display: 'Impact,"Arial Black","Nirmala UI",sans-serif',
  emoji: '"Segoe UI Emoji","Noto Color Emoji","Apple Color Emoji",sans-serif'
};

export const FILTERS = [
  { key: 'none', label: 'Original', css: '' },
  { key: 'bw', label: 'B & W', css: 'grayscale(1)' },
  { key: 'sepia', label: 'Sepia', css: 'sepia(0.85)' },
  { key: 'vintage', label: 'Vintage', css: 'sepia(0.35) contrast(1.1) saturate(0.8) brightness(1.05)' },
  { key: 'warm', label: 'Warm', css: 'sepia(0.25) saturate(1.35) hue-rotate(-8deg)' },
  { key: 'cool', label: 'Cool', css: 'saturate(1.1) hue-rotate(14deg) brightness(1.03)' },
  { key: 'vivid', label: 'Vivid', css: 'saturate(1.6) contrast(1.1)' },
  { key: 'fade', label: 'Fade', css: 'contrast(0.85) brightness(1.1) saturate(0.7)' }
];

const SQUARE_SHAPES = new Set(['circle', 'heart', 'star', 'hexagon']);

// The area a shape really occupies inside a cell (circle/heart/star/hexagon stay square)
export function shapeBox(shape, r) {
  if (SQUARE_SHAPES.has(shape)) {
    const s = Math.min(r.w, r.h);
    return { x: r.x + (r.w - s) / 2, y: r.y + (r.h - s) / 2, w: s, h: s };
  }
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

export function shapePath(ctx, shape, b, radius = 0) {
  const { x, y, w, h } = b;
  ctx.beginPath();
  switch (shape) {
    case 'circle':
    case 'oval':
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      break;
    case 'heart': {
      const X = (u) => x + u * w, Y = (v) => y + v * h;
      ctx.moveTo(X(0.5), Y(0.96));
      ctx.bezierCurveTo(X(0.16), Y(0.74), X(0), Y(0.52), X(0), Y(0.31));
      ctx.bezierCurveTo(X(0), Y(0.13), X(0.14), Y(0.03), X(0.28), Y(0.03));
      ctx.bezierCurveTo(X(0.4), Y(0.03), X(0.48), Y(0.1), X(0.5), Y(0.2));
      ctx.bezierCurveTo(X(0.52), Y(0.1), X(0.6), Y(0.03), X(0.72), Y(0.03));
      ctx.bezierCurveTo(X(0.86), Y(0.03), X(1), Y(0.13), X(1), Y(0.31));
      ctx.bezierCurveTo(X(1), Y(0.52), X(0.84), Y(0.74), X(0.5), Y(0.96));
      ctx.closePath();
      break;
    }
    case 'star': {
      const cx = x + w / 2, cy = y + h / 2 + h * 0.03, R = w / 2, r = R * 0.48;
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const rr = i % 2 ? r : R;
        const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr * (h / w);
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'hexagon': {
      const cx = x + w / 2, cy = y + h / 2;
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 3;
        const px = cx + Math.cos(a) * w / 2, py = cy + Math.sin(a) * h / 2;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'rounded': {
      const rr = Math.max(radius, Math.min(w, h) * 0.18);
      ctx.roundRect(x, y, w, h, Math.min(rr, w / 2, h / 2));
      break;
    }
    default:
      if (radius > 0) ctx.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
      else ctx.rect(x, y, w, h);
  }
}

export function filterFor(ph) {
  const parts = [];
  const b = ph.bright ?? 1, c = ph.contrast ?? 1, s = ph.sat ?? 1;
  if (b !== 1) parts.push(`brightness(${b})`);
  if (c !== 1) parts.push(`contrast(${c})`);
  if (s !== 1) parts.push(`saturate(${s})`);
  const f = FILTERS.find((x) => x.key === ph.filter);
  if (f && f.css) parts.push(f.css);
  return parts.join(' ');
}

// Size of the photo after rotation and crop (in original pixels)
export function effSize(ph) {
  const swap = (ph.rot || 0) % 180 !== 0;
  const Rw = swap ? ph.h : ph.w, Rh = swap ? ph.w : ph.h;
  const c = ph.crop || { x: 0, y: 0, w: 1, h: 1 };
  return { Rw, Rh, c, cw: c.w * Rw, ch: c.h * Rh };
}

// How the photo covers a box: scale + visible centre (keeps the view inside the photo)
export function coverInfo(ph, box, view) {
  const { Rw, Rh, c, cw, ch } = effSize(ph);
  const zoom = clamp(view.zoom || 1, ZOOM_MIN, ZOOM_MAX);
  // Fill = covers the box (extra is cropped). Fit = whole photo visible inside the box.
  const base = view.fit === 'fit' ? Math.min(box.w / cw, box.h / ch) : Math.max(box.w / cw, box.h / ch);
  const s = base * zoom;
  const vw = box.w / s, vh = box.h / s;
  // larger than the box: keep the box covered; smaller: keep the photo inside the box
  const cx = clamp((view.px ?? 0.5) * cw, Math.min(vw / 2, cw - vw / 2), Math.max(vw / 2, cw - vw / 2));
  const cy = clamp((view.py ?? 0.5) * ch, Math.min(vh / 2, ch - vh / 2), Math.max(vh / 2, ch - vh / 2));
  return { s, Rw, Rh, c, cw, ch, cx, cy };
}

export const ZOOM_MIN = 0.1, ZOOM_MAX = 5;
export function clampView(ph, box, view, zmin = ZOOM_MIN) {
  view.zoom = clamp(view.zoom || 1, zmin, ZOOM_MAX);
  const ci = coverInfo(ph, box, view);
  view.px = ci.cx / ci.cw;
  view.py = ci.cy / ci.ch;
}

// Fills the part of the box the photo doesn't cover (blurred copy, white, black or a colour)
function drawPad(ctx, img, ph, b, view) {
  const ci = coverInfo(ph, b, view);
  const ix = b.x + b.w / 2 - ci.cx * ci.s, iy = b.y + b.h / 2 - ci.cy * ci.s;
  const iw = ci.cw * ci.s, ih = ci.ch * ci.s;
  if (ix <= b.x + 0.5 && iy <= b.y + 0.5 && ix + iw >= b.x + b.w - 0.5 && iy + ih >= b.y + b.h - 0.5) return;
  const pad = view.pad || 'blur';
  if (pad === 'blur') {
    const r = Math.max(b.w, b.h) * 0.05;
    ctx.fillStyle = '#808080';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    drawPhotoInto(ctx, img, ph, { x: b.x - r, y: b.y - r, w: b.w + 2 * r, h: b.h + 2 * r }, { px: 0.5, py: 0.5, zoom: 1 }, `blur(${r.toFixed(1)}px)`);
  } else {
    ctx.fillStyle = pad === 'black' ? '#000000' : pad === 'color' ? (view.padColor || '#ffffff') : '#ffffff';
    ctx.fillRect(b.x, b.y, b.w, b.h);
  }
}

// Draws the photo so it covers `box`, with pan/zoom, rotation, flip and filters
export function drawPhotoInto(ctx, img, ph, box, view, extraFilter = '') {
  const ci = coverInfo(ph, box, view);
  ctx.save();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
  ctx.scale(ci.s, ci.s);
  ctx.translate(-(ci.c.x * ci.Rw + ci.cx), -(ci.c.y * ci.Rh + ci.cy));
  ctx.translate(ci.Rw / 2, ci.Rh / 2);
  ctx.rotate(((ph.rot || 0) * Math.PI) / 180);
  ctx.scale(ph.flipX ? -1 : 1, ph.flipY ? -1 : 1);
  const f = (filterFor(ph) + ' ' + extraFilter).trim();
  if (f) ctx.filter = f;
  ctx.drawImage(img, -ph.w / 2, -ph.h / 2, ph.w, ph.h);
  ctx.restore();
}

// One framed photo: shadow + shape clip + photo + border. `r` is already in canvas pixels.
function drawFramed(ctx, img, ph, r, view, shape, st, k, m, opts) {
  const b = shapeBox(shape, r);
  const radius = ((st.radius || 0) / 100) * Math.min(b.w, b.h) / 2;
  if (!ph) {
    if (opts.exporting) return;
    ctx.save();
    shapePath(ctx, shape, b, radius);
    ctx.fillStyle = 'rgba(120,110,150,0.22)';
    ctx.fill();
    ctx.fillStyle = 'rgba(80,70,110,0.55)';
    ctx.font = `${Math.max(12, Math.min(b.w, b.h) * 0.3)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', b.x + b.w / 2, b.y + b.h / 2);
    ctx.restore();
    return;
  }
  const shadow = (st.shadow || 0) / 100;
  if (shadow > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${0.15 + shadow * 0.35})`;
    ctx.shadowBlur = shadow * 0.04 * m * k;
    ctx.shadowOffsetY = shadow * 0.01 * m * k;
    shapePath(ctx, shape, b, radius);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  shapePath(ctx, shape, b, radius);
  ctx.clip();
  if (img) { drawPad(ctx, img, ph, b, view); drawPhotoInto(ctx, img, ph, b, view); }
  else { ctx.fillStyle = '#d6d2df'; ctx.fillRect(b.x, b.y, b.w, b.h); }
  ctx.restore();
  const bw = ((st.border || 0) / 1000) * m * k;
  if (bw > 0) {
    ctx.save();
    shapePath(ctx, shape, b, radius);
    ctx.clip();
    shapePath(ctx, shape, b, radius);
    ctx.lineWidth = bw * 2; // half is clipped away → border stays inside the shape
    ctx.strokeStyle = st.borderColor || '#ffffff';
    ctx.stroke();
    ctx.restore();
  }
}

// ---------- text / stickers ----------
const measureCtx = document.createElement('canvas').getContext('2d');
export function overlayFont(o, sizePx) {
  const fam = o.type === 'sticker' ? FONTS.emoji : (FONTS[o.font] || FONTS.sans);
  return `${o.bold ? '700' : '400'} ${sizePx}px ${fam}`;
}
export function measureOverlay(o) {
  measureCtx.font = overlayFont(o, o.size);
  const lines = String(o.text || ' ').split('\n');
  let w = 0;
  for (const l of lines) w = Math.max(w, measureCtx.measureText(l || ' ').width);
  return { w: w + o.size * 0.3, h: lines.length * o.size * 1.25, lines };
}
export function drawOverlay(ctx, o, k) {
  const { w, h, lines } = measureOverlay(o);
  ctx.save();
  ctx.translate(o.x * k, o.y * k);
  ctx.rotate(((o.rot || 0) * Math.PI) / 180);
  ctx.font = overlayFont(o, o.size * k);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = o.size * 1.25 * k;
  const top = (-h * k) / 2 + lh / 2;
  if (o.bgBox) {
    ctx.fillStyle = o.bgColor || 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.roundRect((-w * k) / 2 - o.size * 0.2 * k, (-h * k) / 2, w * k + o.size * 0.4 * k, h * k, o.size * 0.25 * k);
    ctx.fill();
  }
  if (o.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = o.size * 0.15 * k;
    ctx.shadowOffsetY = o.size * 0.05 * k;
  }
  lines.forEach((line, i) => {
    const y = top + i * lh;
    if (o.stroke && o.type !== 'sticker') {
      ctx.lineJoin = 'round';
      ctx.lineWidth = o.size * 0.14 * k;
      ctx.strokeStyle = o.strokeColor || '#000000';
      ctx.strokeText(line, 0, y);
    }
    ctx.fillStyle = o.color || '#ffffff';
    ctx.fillText(line, 0, y);
  });
  ctx.restore();
}

// ---------- background ----------
function drawBackground(ctx, P, k, getImg, opts) {
  const W = P.W * k, H = P.H * k;
  const bg = P.bg || { type: 'color', color: '#ffffff' };
  if (bg.type === 'gradient') {
    const a = ((bg.angle || 135) * Math.PI) / 180;
    const len = Math.abs(W * Math.cos(a)) + Math.abs(H * Math.sin(a));
    const dx = (Math.cos(a) * len) / 2, dy = (Math.sin(a) * len) / 2;
    const g = ctx.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy);
    g.addColorStop(0, bg.color || '#ffffff');
    g.addColorStop(1, bg.color2 || '#000000');
    ctx.fillStyle = g;
  } else ctx.fillStyle = bg.color || '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const bp = P.bgPhoto;
  if (bp && bp.photoId) {
    const ph = P.photos.find((p) => p.id === bp.photoId);
    const img = ph && getImg(ph.id);
    if (ph && img) {
      const m = Math.min(P.W, P.H);
      const r = ((bp.blur || 0) / 100) * 0.05 * m * k;
      // Draw a little larger than the canvas so blurred edges don't fade to white
      const pad = r * 2;
      const box = { x: -pad, y: -pad, w: W + pad * 2, h: H + pad * 2 };
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.clip();
      drawPhotoInto(ctx, img, ph, box, bp, r > 0.3 ? `blur(${r.toFixed(1)}px)` : '');
      ctx.restore();
    }
    if ((bp.dim || 0) > 0) {
      ctx.fillStyle = `rgba(0,0,0,${bp.dim / 100})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
  void opts;
}

// ---------- full collage ----------
// k = canvas pixels per project pixel. getImg(id) returns an image or null.
export function renderProject(ctx, P, k, getImg, opts = {}) {
  const W = P.W * k, H = P.H * k;
  const m = Math.min(P.W, P.H);
  const st = P.style;
  ctx.save();
  ctx.clearRect(0, 0, W, H);

  // background (cached on screen because blur is slow)
  const bc = opts.bgCache;
  if (bc) {
    const ready = P.bgPhoto && P.bgPhoto.photoId ? !!getImg(P.bgPhoto.photoId) : false;
    const ph = P.bgPhoto && P.photos.find((p) => p.id === P.bgPhoto.photoId);
    const key = JSON.stringify([P.bg, P.bgPhoto, ph, P.W, P.H, k, ready]);
    if (bc.key !== key || !bc.canvas) {
      bc.canvas = bc.canvas || document.createElement('canvas');
      bc.canvas.width = Math.max(1, Math.round(W));
      bc.canvas.height = Math.max(1, Math.round(H));
      drawBackground(bc.canvas.getContext('2d'), P, k, getImg, opts);
      bc.key = key;
    }
    ctx.drawImage(bc.canvas, 0, 0);
  } else drawBackground(ctx, P, k, getImg, opts);

  const byId = new Map(P.photos.map((p) => [p.id, p]));
  let geo = null;
  if (P.mode === 'free') {
    for (const it of P.free) {
      const ph = byId.get(it.photoId);
      ctx.save();
      ctx.translate(it.x * k, it.y * k);
      ctx.rotate(((it.rot || 0) * Math.PI) / 180);
      const r = { x: (-it.w / 2) * k, y: (-it.h / 2) * k, w: it.w * k, h: it.h * k };
      drawFramed(ctx, ph ? getImg(ph.id, Math.max(r.w, r.h) * (it.zoom || 1)) : null, ph, r, it, it.shape || 'rect', st, k, m, opts);
      ctx.restore();
    }
  } else {
    geo = computeGrid(P);
    for (const ci of geo.order) {
      const c = geo.cells[ci];
      if (!c) continue;
      const cell = P.cells[c.i] || {};
      const ph = cell.photoId ? byId.get(cell.photoId) : null;
      const r = { x: c.x * k, y: c.y * k, w: c.w * k, h: c.h * k };
      drawFramed(ctx, ph ? getImg(ph.id, Math.max(r.w, r.h) * (cell.zoom || 1)) : null, ph, r, cell, cell.shape || 'rect', st, k, m, opts);
    }
  }
  for (const o of P.overlays) drawOverlay(ctx, o, k);
  ctx.restore();
  return geo;
}

// Async version for export: loads each full-size photo only when needed
export async function renderForExport(ctx, P, k, loadFull, opts) {
  // For each photo find how big it is drawn, so we decode it only as large as needed
  // (100 full-size photos at once would run out of memory).
  const byId = new Map(P.photos.map((p) => [p.id, p]));
  const need = new Map();
  const note = (id, box, view) => {
    const ph = byId.get(id);
    if (!ph) return;
    const s = coverInfo(ph, box, view).s;
    need.set(id, Math.max(need.get(id) || 0, s));
  };
  if (P.bgPhoto && P.bgPhoto.photoId) note(P.bgPhoto.photoId, { x: 0, y: 0, w: P.W * k, h: P.H * k }, P.bgPhoto);
  if (P.mode === 'free') {
    for (const it of P.free) if (it.photoId) note(it.photoId, shapeBox(it.shape, { x: 0, y: 0, w: it.w * k, h: it.h * k }), it);
  } else {
    const geo = computeGrid(P);
    for (const c of geo.cells) {
      const cell = c && P.cells[c.i];
      if (cell && cell.photoId) note(cell.photoId, shapeBox(cell.shape, { x: 0, y: 0, w: c.w * k, h: c.h * k }), cell);
    }
  }
  const imgs = new Map();
  let i = 0;
  for (const [id, s] of need) {
    if (opts && opts.onProgress) opts.onProgress(++i, need.size);
    imgs.set(id, await loadFull(id, Math.min(1, s * 1.05)));
  }
  renderProject(ctx, P, k, (id) => imgs.get(id) || null, { exporting: true });
  for (const im of imgs.values()) if (im && im.close) im.close();
}
