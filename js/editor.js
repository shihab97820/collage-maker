// The editor: canvas, touch/mouse gestures, selection, undo/redo, autosave
import { $, el, clamp, uid, toast, busy, debounce, menuDialog, alertDialog, canvasToBlob } from './util.js';
import * as db from './db.js';
import { presetsFor, autoGrid, computeGrid, numberTree } from './layouts.js';
import { renderProject, shapeBox, coverInfo, clampView, measureOverlay, effSize } from './render.js';
import { importFiles, getPreview, setOnReady, clearCache, newPhoto } from './photos.js';
import { renderPanel } from './panels.js';
import { isCropOpen, closeCrop, openCrop } from './crop.js';
import { openExport } from './export.js';

let app = null;
let P = null;
let sel = null; // {kind:'cell'|'free'|'ov', i}
let panelName = null;
let panInside = false; // free mode: drag moves the photo inside its frame
let canvas, ctx, stage;
let k = 1, dpr = 1;
const bgCache = {};
let hist = { stack: [], idx: -1 };
let drawQueued = false;
let savePromise = Promise.resolve();
let guides = null;
let dropTarget = null;

export const getP = () => P;
export const getSel = () => sel;
export const getPanelName = () => panelName;
const mm = () => Math.min(P.W, P.H);

export function newCell(shape) { return { photoId: null, px: 0.5, py: 0.5, zoom: 1, shape: shape || 'rect' }; }

export function newProject() {
  const g = presetsFor(4)[0];
  return {
    id: uid(), name: 'My Collage', created: Date.now(), updated: Date.now(), v: 1,
    W: 2048, H: 2048, sizeKey: 'square',
    mode: 'grid', tree: g.tree, floats: g.floats, cells: Array.from({ length: g.count }, () => newCell()),
    free: [], overlays: [], photos: [],
    style: { gap: 12, radius: 0, border: 0, borderColor: '#ffffff', shadow: 0 },
    bg: { type: 'color', color: '#ffffff', color2: '#7c3aed', angle: 135 },
    bgPhoto: null
  };
}

// ================= init =================
export function initEditor(a) {
  app = a;
  canvas = $('#canvas');
  ctx = canvas.getContext('2d');
  stage = $('#stage');
  const trayRefresh = debounce(() => { if (panelName === 'photos' || panelName === 'bg') renderPanel(panelName); }, 250);
  setOnReady(() => { requestDraw(); trayRefresh(); });
  new ResizeObserver(() => { if (P) fit(); }).observe(stage);

  $('#btnBack').addEventListener('click', () => app.goHome());
  $('#btnUndo').addEventListener('click', undo);
  $('#btnRedo').addEventListener('click', redo);
  $('#btnExport').addEventListener('click', () => { if (P) { save.flush(); openExport(P); } });
  $('#panelClose').addEventListener('click', closePanel);
  $('#projName').addEventListener('change', (e) => { P.name = e.target.value.trim() || 'My Collage'; commit(); });
  for (const b of document.querySelectorAll('#toolbar button')) {
    b.addEventListener('click', () => (panelName === b.dataset.panel ? closePanel() : openPanel(b.dataset.panel)));
  }
  $('#fileInput').addEventListener('change', (e) => {
    const files = e.target.files;
    const target = pendingTarget;
    pendingTarget = null;
    if (files && files.length) addFiles(files, target);
    e.target.value = '';
  });

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const t = hitTest(toProj(e));
    if (t && t.kind !== 'divider') { sel = t; updateSelBar(); requestDraw(); contextMenu(); }
  });
  canvas.addEventListener('dblclick', (e) => {
    const t = hitTest(toProj(e));
    if (!t || t.kind === 'divider') return;
    sel = t;
    openPanel(t.kind === 'ov' ? 'text' : 'edit');
  });
  document.addEventListener('keydown', onKey);

  // drag & drop from the PC
  stage.addEventListener('dragover', (e) => {
    if (!P || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    $('#dropHint').classList.remove('hidden');
  });
  stage.addEventListener('dragleave', (e) => { if (e.target === stage || e.target.id === 'dropHint') $('#dropHint').classList.add('hidden'); });
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    $('#dropHint').classList.add('hidden');
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length) return;
    const t = hitTest(toProj(e));
    addFiles(files, t && t.kind === 'cell' ? { slot: t.i } : null);
  });
}

// ================= open / close =================
export async function openProject(p, opts = {}) {
  P = upgrade(p);
  sel = null;
  panInside = false;
  $('#projName').value = P.name;
  resetHistory();
  closePanel();
  fit();
  updateSelBar();
  if (opts.firstTime) openPanel('photos');
}

function upgrade(p) {
  p.free = p.free || [];
  p.overlays = p.overlays || [];
  p.photos = p.photos || [];
  p.style = Object.assign({ gap: 12, radius: 0, border: 0, borderColor: '#ffffff', shadow: 0 }, p.style || {});
  p.bg = p.bg || { type: 'color', color: '#ffffff' };
  if (!p.tree) { const g = presetsFor(4)[0]; p.tree = g.tree; p.floats = g.floats; p.cells = Array.from({ length: g.count }, () => newCell()); }
  p.floats = p.floats || [];
  return p;
}

export async function closeProject() {
  if (!P) return;
  save.flush();
  await savePromise;
  if (isCropOpen()) closeCrop();
  closePanel();
  P = null;
  sel = null;
  clearCache();
  bgCache.key = null;
}

// Back button inside the editor: crop → panel → selection → (false = go home)
export function handleBack() {
  if (isCropOpen()) { closeCrop(); return true; }
  if (panelName) { closePanel(); return true; }
  if (sel) { select(null); return true; }
  return false;
}

// ================= history & save =================
const ser = () => JSON.stringify(P, (key, v) => (key === 'thumb' || key === 'updated' ? undefined : v));

function resetHistory() { hist = { stack: [ser()], idx: 0 }; updUndo(); }

export function commit() {
  if (!P) return;
  const s = ser();
  if (s === hist.stack[hist.idx]) return;
  hist.stack = hist.stack.slice(0, hist.idx + 1);
  hist.stack.push(s);
  if (hist.stack.length > 80) hist.stack.shift();
  hist.idx = hist.stack.length - 1;
  updUndo();
  save();
}

function restore(i) {
  const thumb = P.thumb;
  hist.idx = i;
  P = JSON.parse(hist.stack[i]);
  P.thumb = thumb;
  $('#projName').value = P.name;
  if (sel && !selExists(sel)) sel = null;
  fit();
  refreshUI();
  updUndo();
  save();
}
export function undo() { if (P && hist.idx > 0) restore(hist.idx - 1); }
export function redo() { if (P && hist.idx < hist.stack.length - 1) restore(hist.idx + 1); }
function updUndo() {
  $('#btnUndo').disabled = !(hist.idx > 0);
  $('#btnRedo').disabled = !(hist.idx < hist.stack.length - 1);
}

const save = debounce(() => {
  if (!P) return;
  const p = P;
  p.updated = Date.now();
  try { p.thumb = makeThumb(p); } catch (e) { /* ignore */ }
  savePromise = db.putProject(JSON.parse(JSON.stringify(p))).catch((e) => {
    console.error(e);
    toast('Could not save. Is the device storage full?');
  });
}, 700);

function makeThumb(p) {
  const s = 320 / Math.max(p.W, p.H);
  const c = document.createElement('canvas');
  c.width = Math.round(p.W * s);
  c.height = Math.round(p.H * s);
  renderProject(c.getContext('2d'), p, s, getPreview, { exporting: true });
  return c.toDataURL('image/jpeg', 0.7);
}

// ================= drawing =================
function fit() {
  if (!P) return;
  const r = stage.getBoundingClientRect();
  if (r.width < 10 || r.height < 10) return;
  const pad = r.width < 600 ? 10 : 24;
  k = Math.min((r.width - pad * 2) / P.W, (r.height - pad * 2) / P.H);
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const cw = P.W * k, ch = P.H * k;
  canvas.style.width = cw + 'px';
  canvas.style.height = ch + 'px';
  canvas.width = Math.max(1, Math.round(cw * dpr));
  canvas.height = Math.max(1, Math.round(ch * dpr));
  draw();
}

export function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; draw(); });
}

function draw() {
  if (!P) return;
  const K = k * dpr;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  renderProject(ctx, P, K, getPreview, { bgCache });
  drawUI(K);
}

const ACC = '#7c3aed';
function drawUI(K) {
  ctx.save();
  const px = dpr; // one CSS pixel
  // divider handles
  if (P.mode === 'grid' && panelName !== 'bg') {
    const geo = computeGrid(P);
    // with many photos, only show the handles around the selected photo (less clutter)
    const many = geo.cells.length > 12;
    const sc = sel && sel.kind === 'cell' ? geo.cells[sel.i] : null;
    const pad = geo.gap + 1;
    for (const d of geo.dividers) {
      const len = (d.dir === 'h' ? d.h : d.w) * k;
      if (len < 46) continue;
      if (many && !(sc && d.x < sc.x + sc.w + pad && d.x + d.w > sc.x - pad && d.y < sc.y + sc.h + pad && d.y + d.h > sc.y - pad)) continue;
      const cx = (d.x + d.w / 2) * K, cy = (d.y + d.h / 2) * K;
      const a = 16 * px, b = 5 * px;
      ctx.beginPath();
      if (d.dir === 'h') ctx.roundRect(cx - b, cy - a, b * 2, a * 2, b); else ctx.roundRect(cx - a, cy - b, a * 2, b * 2, b);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.strokeStyle = ACC;
      ctx.lineWidth = 1.5 * px;
      ctx.fill();
      ctx.stroke();
    }
  }
  // selection
  if (sel && selExists(sel)) {
    ctx.strokeStyle = ACC;
    ctx.lineWidth = 3 * px;
    if (sel.kind === 'cell') {
      const r = cellBox(sel.i);
      if (r) { ctx.strokeRect(r.x * K, r.y * K, r.w * K, r.h * K); }
    } else {
      const b = selBox(sel);
      ctx.translate(b.cx * K, b.cy * K);
      ctx.rotate((b.rot * Math.PI) / 180);
      const w = b.w * K, h = b.h * K;
      ctx.setLineDash([8 * px, 6 * px]);
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.setLineDash([]);
      const hr = 9 * px;
      ctx.beginPath();
      ctx.moveTo(0, -h / 2);
      ctx.lineTo(0, -h / 2 - ROT_OFF * px);
      ctx.stroke();
      const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2], [0, -h / 2 - ROT_OFF * px]];
      pts.forEach(([x, y], i) => {
        ctx.beginPath();
        ctx.arc(x, y, i === 4 ? hr * 1.2 : hr, 0, Math.PI * 2);
        ctx.fillStyle = i === 4 ? ACC : '#ffffff';
        ctx.fill();
        ctx.stroke();
      });
      if (sel.kind === 'free' && panInside) {
        ctx.fillStyle = 'rgba(124,58,237,0.85)';
        ctx.font = `${13 * px}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('Moving photo inside', 0, h / 2 + 18 * px);
      }
    }
  }
  ctx.restore();
  // swap target
  if (dropTarget) {
    ctx.save();
    const r = dropTarget.kind === 'cell' ? cellBox(dropTarget.i) : null;
    ctx.strokeStyle = '#ec4899';
    ctx.lineWidth = 5 * px;
    if (r) ctx.strokeRect(r.x * K, r.y * K, r.w * K, r.h * K);
    else if (dropTarget.kind === 'free') {
      const b = selBox(dropTarget);
      ctx.translate(b.cx * K, b.cy * K);
      ctx.rotate((b.rot * Math.PI) / 180);
      ctx.strokeRect((-b.w / 2) * K, (-b.h / 2) * K, b.w * K, b.h * K);
    }
    ctx.restore();
  }
  // centre guides while moving
  if (guides) {
    ctx.save();
    ctx.strokeStyle = '#ec4899';
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([6 * px, 4 * px]);
    if (guides.x) { ctx.beginPath(); ctx.moveTo((P.W / 2) * K, 0); ctx.lineTo((P.W / 2) * K, P.H * K); ctx.stroke(); }
    if (guides.y) { ctx.beginPath(); ctx.moveTo(0, (P.H / 2) * K); ctx.lineTo(P.W * K, (P.H / 2) * K); ctx.stroke(); }
    ctx.restore();
  }
}
const ROT_OFF = 34;

// ================= geometry helpers =================
function cellBox(i) {
  const geo = computeGrid(P);
  const c = geo.cells[i];
  if (!c) return null;
  return shapeBox((P.cells[i] || {}).shape, c);
}
function selExists(s) {
  if (!P || !s) return false;
  if (s.kind === 'cell') return P.mode === 'grid' && s.i < P.cells.length;
  if (s.kind === 'free') return P.mode === 'free' && s.i < P.free.length;
  if (s.kind === 'ov') return s.i < P.overlays.length;
  return false;
}
function selBox(s) {
  if (s.kind === 'free') { const it = P.free[s.i]; return { cx: it.x, cy: it.y, w: it.w, h: it.h, rot: it.rot || 0 }; }
  const o = P.overlays[s.i];
  const m = measureOverlay(o);
  return { cx: o.x, cy: o.y, w: m.w, h: m.h, rot: o.rot || 0 };
}
function toLocal(b, pt) {
  const a = (-b.rot * Math.PI) / 180;
  const dx = pt.x - b.cx, dy = pt.y - b.cy;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}
function toProj(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
}

// what is under a point (top-most first)
function hitTest(pt, exclude) {
  for (let i = P.overlays.length - 1; i >= 0; i--) {
    const b = selBox({ kind: 'ov', i });
    const l = toLocal(b, pt);
    if (Math.abs(l.x) <= b.w / 2 && Math.abs(l.y) <= b.h / 2) return { kind: 'ov', i };
  }
  if (P.mode === 'free') {
    for (let i = P.free.length - 1; i >= 0; i--) {
      if (exclude && exclude.kind === 'free' && exclude.i === i) continue;
      const b = selBox({ kind: 'free', i });
      const l = toLocal(b, pt);
      if (Math.abs(l.x) <= b.w / 2 && Math.abs(l.y) <= b.h / 2) return { kind: 'free', i };
    }
    return null;
  }
  const geo = computeGrid(P);
  if (!exclude) {
    const tol = Math.max(geo.gap, 18 / k) / 2;
    for (const d of geo.dividers) {
      const cx = d.x + d.w / 2, cy = d.y + d.h / 2;
      if (d.dir === 'h' ? (Math.abs(pt.x - cx) <= tol && pt.y >= d.y && pt.y <= d.y + d.h)
        : (Math.abs(pt.y - cy) <= tol && pt.x >= d.x && pt.x <= d.x + d.w)) {
        // don't steal touches from a floating circle on top
        const onFloat = geo.cells.some((c) => c && c.float && inBox(pt, shapeBox(P.cells[c.i].shape, c)));
        if (!onFloat) return { kind: 'divider', d };
      }
    }
  }
  const order = geo.cells.filter(Boolean).sort((a, b) => (b.float ? 1 : 0) - (a.float ? 1 : 0));
  for (const c of order) {
    if (exclude && exclude.kind === 'cell' && exclude.i === c.i) continue;
    const box = c.float ? shapeBox(P.cells[c.i].shape, c) : c;
    if (inBox(pt, box)) return { kind: 'cell', i: c.i };
  }
  return null;
}
const inBox = (p, b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;

function photoOf(s) {
  if (!s) return null;
  const id = s.kind === 'cell' ? (P.cells[s.i] || {}).photoId : s.kind === 'free' ? P.free[s.i].photoId : null;
  return id ? P.photos.find((p) => p.id === id) : null;
}
export const selectedPhoto = () => photoOf(sel);

// the object holding pan/zoom (cell, free item or background) and its box in project units
function viewTarget(s) {
  if (s === 'bg') return { view: P.bgPhoto, box: { x: 0, y: 0, w: P.W, h: P.H }, ph: P.photos.find((p) => p.id === P.bgPhoto.photoId) };
  if (s.kind === 'cell') {
    const box = cellBox(s.i);
    return { view: P.cells[s.i], box, ph: photoOf(s) };
  }
  if (s.kind === 'free') {
    const it = P.free[s.i];
    return { view: it, box: shapeBox(it.shape, { x: 0, y: 0, w: it.w, h: it.h }), ph: photoOf(s) };
  }
  return null;
}
function panBy(vt, dx, dy) {
  if (!vt || !vt.ph || !vt.box) return;
  const ci = coverInfo(vt.ph, vt.box, vt.view);
  let ddx = dx, ddy = dy;
  if (vt.rot) { // free item is rotated: turn the finger movement into the item's own direction
    const a = (-vt.rot * Math.PI) / 180;
    ddx = dx * Math.cos(a) - dy * Math.sin(a);
    ddy = dx * Math.sin(a) + dy * Math.cos(a);
  }
  vt.view.px = (ci.cx - ddx / ci.s) / ci.cw;
  vt.view.py = (ci.cy - ddy / ci.s) / ci.ch;
  clampView(vt.ph, vt.box, vt.view);
}
function zoomBy(vt, f) {
  if (!vt || !vt.ph || !vt.box) return;
  vt.view.zoom = clamp((vt.view.zoom || 1) * f, 1, 8);
  clampView(vt.ph, vt.box, vt.view);
}
const bgMoveMode = () => panelName === 'bg' && P.bgPhoto && P.bgPhoto.photoId;

// ================= pointer gestures =================
const ptrs = new Map();
let g = null;     // one-finger gesture
let pinch = null; // two-finger gesture
let lastTap = { t: 0, key: '' };

function onDown(e) {
  if (!P) return;
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2) { startPinch(); return; }
  if (ptrs.size > 2 || e.button === 2) return;
  const pt = toProj(e);
  g = { type: null, start: pt, last: pt, sx: e.clientX, sy: e.clientY, moved: false, target: null };

  if (bgMoveMode()) { g.type = 'bgpan'; return; }

  // handles of the selected free photo / text
  if (sel && (sel.kind === 'free' || sel.kind === 'ov') && selExists(sel)) {
    const b = selBox(sel);
    const l = toLocal(b, pt);
    const hr = (e.pointerType === 'touch' ? 22 : 13) / k;
    const near = (x, y) => Math.hypot(l.x - x, l.y - y) <= hr;
    if (near(0, -b.h / 2 - ROT_OFF / k)) {
      g.type = 'rotate'; g.target = sel; g.b = b;
      g.a0 = Math.atan2(pt.y - b.cy, pt.x - b.cx); g.rot0 = b.rot;
      return;
    }
    if (near(-b.w / 2, -b.h / 2) || near(b.w / 2, -b.h / 2) || near(b.w / 2, b.h / 2) || near(-b.w / 2, b.h / 2)) {
      g.type = 'scale'; g.target = sel; g.b = b;
      g.d0 = Math.hypot(pt.x - b.cx, pt.y - b.cy);
      g.snap = snapshot(sel);
      return;
    }
  }
  const t = hitTest(pt);
  g.target = t;
  if (!t) return;
  if (t.kind === 'divider') { g.type = 'divider'; g.s0 = t.d.node.s.slice(); return; }
  if (t.kind === 'ov' || (t.kind === 'free' && !(panInside && sel && sel.kind === 'free' && sel.i === t.i))) {
    if (!sameSel(sel, t)) { panInside = false; select(t); }
    g.type = 'move';
    g.x0 = t.kind === 'ov' ? P.overlays[t.i].x : P.free[t.i].x;
    g.y0 = t.kind === 'ov' ? P.overlays[t.i].y : P.free[t.i].y;
  } else {
    g.type = 'pan';
  }
  // long press: lift the photo to swap, or open the menu
  if ((t.kind === 'cell' || t.kind === 'free') && photoOf(t)) {
    g.lp = setTimeout(() => {
      if (!g || g.moved || ptrs.size !== 1) return;
      g.lifted = true;
      if (navigator.vibrate) try { navigator.vibrate(25); } catch (err) { /* ignore */ }
      showGhost(photoOf(t), e.clientX, e.clientY);
    }, 450);
  }
}

function onMove(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch) { updatePinch(); return; }
  if (!g) return;
  if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 6) {
    g.moved = true;
    if (!g.lifted) clearTimeout(g.lp);
  }
  if (!g.moved) return;
  const pt = toProj(e);
  const dx = pt.x - g.last.x, dy = pt.y - g.last.y;
  g.last = pt;

  if (g.lifted) {
    moveGhost(e.clientX, e.clientY);
    const t = hitTest(pt, g.target);
    dropTarget = t && (t.kind === 'cell' || t.kind === 'free') ? t : null;
    requestDraw();
    return;
  }
  switch (g.type) {
    case 'bgpan': panBy(viewTarget('bg'), dx, dy); bgCache.key = null; break;
    case 'pan': {
      const t = g.target;
      if (!sameSel(sel, t)) select(t);
      const vt = viewTarget(t);
      if (t.kind === 'free') vt.rot = P.free[t.i].rot || 0;
      panBy(vt, dx, dy);
      break;
    }
    case 'divider': {
      const d = g.target.d;
      const delta = (d.dir === 'h' ? pt.x - g.start.x : pt.y - g.start.y) / d.total;
      const s = d.node.s, i = d.idx;
      const sum = g.s0[i] + g.s0[i + 1];
      const a = clamp(g.s0[i] + delta, 0.06, sum - 0.06);
      s[i] = a;
      s[i + 1] = sum - a;
      break;
    }
    case 'move': {
      const o = g.target.kind === 'ov' ? P.overlays[g.target.i] : P.free[g.target.i];
      let nx = g.x0 + (pt.x - g.start.x), ny = g.y0 + (pt.y - g.start.y);
      const snap = 8 / k;
      guides = { x: Math.abs(nx - P.W / 2) < snap, y: Math.abs(ny - P.H / 2) < snap };
      if (guides.x) nx = P.W / 2;
      if (guides.y) ny = P.H / 2;
      o.x = nx; o.y = ny;
      break;
    }
    case 'scale': {
      const f = Math.max(0.05, Math.hypot(pt.x - g.b.cx, pt.y - g.b.cy) / g.d0);
      applyScale(g.target, g.snap, f);
      break;
    }
    case 'rotate': {
      const a = Math.atan2(pt.y - g.b.cy, pt.x - g.b.cx);
      let r = g.rot0 + ((a - g.a0) * 180) / Math.PI;
      r = ((r % 360) + 360) % 360;
      for (const s of [0, 90, 180, 270, 360]) if (Math.abs(r - s) < 4) r = s % 360;
      setRot(g.target, r);
      break;
    }
  }
  requestDraw();
}

function onUp(e) {
  ptrs.delete(e.pointerId);
  if (pinch) {
    if (ptrs.size < 2) { pinch = null; g = null; commit(); }
    return;
  }
  if (!g) return;
  clearTimeout(g.lp);
  const gg = g;
  g = null;
  guides = null;
  if (gg.lifted) {
    hideGhost();
    const dt = dropTarget;
    dropTarget = null;
    if (gg.moved && dt) { swapPhotos(gg.target, dt); select(dt); commit(); toast('Photos swapped'); }
    else if (!gg.moved) { select(gg.target); contextMenu(); }
    requestDraw();
    return;
  }
  if (!gg.moved) {
    const t = gg.target;
    if (!t || t.kind === 'divider') { if (!t) select(null); }
    else {
      const key = t.kind + t.i;
      const dbl = lastTap.key === key && Date.now() - lastTap.t < 320;
      lastTap = { t: Date.now(), key };
      if (!sameSel(sel, t)) panInside = false;
      select(t);
      if (t.kind === 'cell' && !P.cells[t.i].photoId) pickPhotos({ slot: t.i });
      else if (dbl && e.pointerType !== 'mouse') openPanel(t.kind === 'ov' ? 'text' : 'edit');
    }
  } else {
    commit();
    if (gg.type === 'pan' && P.mode === 'grid') moveHint();
  }
  requestDraw();
}

// first time someone drags a photo in Layout mode, explain how to move it anywhere
function moveHint() {
  let shown = 0;
  try { shown = +localStorage.getItem('cm-move-hint') || 0; } catch (e) { /* ignore */ }
  if (shown >= 2) return;
  try { localStorage.setItem('cm-move-hint', String(shown + 1)); } catch (e) { /* ignore */ }
  toast('Dragging moves the photo inside its box. To move it anywhere, tap ✥ Move anywhere.', 4500);
}

function onCancel(e) {
  ptrs.delete(e.pointerId);
  if (g) clearTimeout(g.lp);
  hideGhost();
  dropTarget = null;
  guides = null;
  if (pinch && ptrs.size < 2) pinch = null;
  g = null;
  commit();
  requestDraw();
}

function startPinch() {
  if (g) { clearTimeout(g.lp); if (g.lifted) hideGhost(); }
  dropTarget = null;
  const [a, b] = [...ptrs.values()];
  const r = canvas.getBoundingClientRect();
  const mid = { x: ((a.x + b.x) / 2 - r.left) / k, y: ((a.y + b.y) / 2 - r.top) / k };
  let target = bgMoveMode() ? 'bg' : (g && g.target && g.target.kind !== 'divider' ? g.target : null);
  if (!target) target = hitTest(mid);
  if (target && target.kind === 'divider') target = null;
  if (!target && sel) target = sel;
  if (target && target !== 'bg' && !sameSel(sel, target)) select(target);
  pinch = {
    target, d0: Math.hypot(a.x - b.x, a.y - b.y), a0: Math.atan2(b.y - a.y, b.x - a.x), mid0: mid,
    snap: target && target !== 'bg' && target.kind !== 'cell' ? snapshot(target) : null,
    zoom0: target === 'bg' ? (P.bgPhoto.zoom || 1) : null
  };
  if (target && target !== 'bg' && target.kind === 'cell') pinch.zoom0 = P.cells[target.i].zoom || 1;
  if (target && target.kind === 'free' && panInside) pinch.zoom0 = P.free[target.i].zoom || 1;
  g = null;
}

function updatePinch() {
  const [a, b] = [...ptrs.values()];
  if (!a || !b || !pinch.target) return;
  const f = Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinch.d0);
  const da = ((Math.atan2(b.y - a.y, b.x - a.x) - pinch.a0) * 180) / Math.PI;
  const r = canvas.getBoundingClientRect();
  const mid = { x: ((a.x + b.x) / 2 - r.left) / k, y: ((a.y + b.y) / 2 - r.top) / k };
  const t = pinch.target;
  if (t === 'bg' || t.kind === 'cell' || (t.kind === 'free' && panInside)) {
    const vt = viewTarget(t);
    vt.view.zoom = clamp(pinch.zoom0 * f, 1, 8);
    clampView(vt.ph, vt.box, vt.view);
    if (t === 'bg') bgCache.key = null;
  } else {
    const s = pinch.snap;
    applyScale(t, s, f);
    setRot(t, (((s.rot || 0) + da) % 360 + 360) % 360);
    const o = t.kind === 'ov' ? P.overlays[t.i] : P.free[t.i];
    o.x = s.x + (mid.x - pinch.mid0.x);
    o.y = s.y + (mid.y - pinch.mid0.y);
  }
  requestDraw();
}

function snapshot(t) {
  const o = t.kind === 'ov' ? P.overlays[t.i] : P.free[t.i];
  return { x: o.x, y: o.y, w: o.w, h: o.h, size: o.size, rot: o.rot || 0 };
}
function applyScale(t, s, f) {
  const m = mm();
  if (t.kind === 'ov') P.overlays[t.i].size = clamp(s.size * f, m * 0.01, m * 1.5);
  else if (t.kind === 'free') {
    const it = P.free[t.i];
    const ff = clamp(f, (m * 0.03) / Math.min(s.w, s.h), (m * 3) / Math.max(s.w, s.h));
    it.w = s.w * ff;
    it.h = s.h * ff;
  }
}
function setRot(t, r) {
  if (t.kind === 'ov') P.overlays[t.i].rot = r;
  else if (t.kind === 'free') P.free[t.i].rot = r;
}

const commitSoon = debounce(() => commit(), 400);
function onWheel(e) {
  if (!P) return;
  e.preventDefault();
  const f = e.deltaY < 0 ? 1.1 : 1 / 1.1;
  const pt = toProj(e);
  if (bgMoveMode()) { zoomBy(viewTarget('bg'), f); bgCache.key = null; requestDraw(); commitSoon(); return; }
  let t = hitTest(pt);
  if (!t || t.kind === 'divider') return;
  if (!sameSel(sel, t)) { panInside = false; select(t); }
  if (t.kind === 'cell' || (t.kind === 'free' && panInside)) zoomBy(viewTarget(t), f);
  else {
    const s = snapshot(t);
    if (e.shiftKey) setRot(t, ((s.rot + (e.deltaY < 0 ? 5 : -5)) % 360 + 360) % 360);
    else applyScale(t, s, f);
  }
  requestDraw();
  commitSoon();
}

function onKey(e) {
  if (!P || !$('#editor').classList.contains('active') || isCropOpen()) return;
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && key === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && key === 'y' && !typing) { e.preventDefault(); redo(); return; }
  if (typing) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); doAction('delete'); return; }
  if (e.key === 'Escape') { handleBack(); return; }
  if (sel && (sel.kind === 'free' || sel.kind === 'ov') && e.key.startsWith('Arrow')) {
    e.preventDefault();
    const o = sel.kind === 'ov' ? P.overlays[sel.i] : P.free[sel.i];
    const step = (e.shiftKey ? 0.02 : 0.004) * mm();
    if (e.key === 'ArrowLeft') o.x -= step;
    if (e.key === 'ArrowRight') o.x += step;
    if (e.key === 'ArrowUp') o.y -= step;
    if (e.key === 'ArrowDown') o.y += step;
    requestDraw();
    commitSoon();
  }
}

// ================= swap ghost =================
function showGhost(ph, x, y) {
  const gh = $('#ghost');
  const im = ph && getPreview(ph.id);
  gh.style.backgroundImage = im ? `url(${im.src})` : '';
  gh.classList.remove('hidden');
  moveGhost(x, y);
}
function moveGhost(x, y) { const gh = $('#ghost'); gh.style.left = x + 'px'; gh.style.top = y + 'px'; }
function hideGhost() { $('#ghost').classList.add('hidden'); }

function swapPhotos(a, b) {
  const A = a.kind === 'cell' ? P.cells[a.i] : P.free[a.i];
  const B = b.kind === 'cell' ? P.cells[b.i] : P.free[b.i];
  [A.photoId, B.photoId] = [B.photoId, A.photoId];
  for (const o of [A, B]) { o.px = 0.5; o.py = 0.5; o.zoom = 1; }
}

// ================= selection & actions =================
const sameSel = (a, b) => !!a && !!b && a.kind === b.kind && a.i === b.i;

export function select(t) {
  sel = t && t.kind !== 'divider' ? { kind: t.kind, i: t.i } : null;
  updateSelBar();
  if (panelName === 'edit' || panelName === 'shape' || panelName === 'text') renderPanel(panelName);
  requestDraw();
}

function actionsFor(s) {
  if (!s || !selExists(s)) return [];
  if (s.kind === 'ov') {
    return [
      { key: 'edittext', icon: '✏️', label: 'Edit' },
      { key: 'front', icon: '⬆️', label: 'Front' },
      { key: 'dup', icon: '⧉', label: 'Copy' },
      { key: 'delete', icon: '🗑️', label: 'Delete', danger: true }
    ];
  }
  const has = !!photoOf(s);
  if (s.kind === 'cell') {
    if (!has) return [
      { key: 'add', icon: '➕', label: 'Add photo' },
      { key: 'shape', icon: '⬟', label: 'Shape' }
    ];
    return [
      { key: 'free', icon: '✥', label: 'Move anywhere' },
      { key: 'edit', icon: '🎚️', label: 'Adjust' },
      { key: 'shape', icon: '⬟', label: 'Shape' },
      { key: 'crop', icon: '✂️', label: 'Crop' },
      { key: 'replace', icon: '🔄', label: 'Replace' },
      { key: 'fit', icon: '↺', label: 'Reset zoom' },
      { key: 'delete', icon: '✖️', label: 'Remove', danger: true }
    ];
  }
  return [
    { key: 'edit', icon: '🎚️', label: 'Adjust' },
    { key: 'shape', icon: '⬟', label: 'Shape' },
    { key: 'inside', icon: panInside ? '✋' : '🔍', label: panInside ? 'Move frame' : 'Pan inside' },
    { key: 'crop', icon: '✂️', label: 'Crop' },
    { key: 'front', icon: '⬆️', label: 'Front' },
    { key: 'back', icon: '⬇️', label: 'Back' },
    { key: 'dup', icon: '⧉', label: 'Copy' },
    { key: 'replace', icon: '🔄', label: 'Replace' },
    { key: 'delete', icon: '🗑️', label: 'Delete', danger: true }
  ];
}

export function updateSelBar() {
  const bar = $('#selBar');
  const acts = actionsFor(sel);
  bar.innerHTML = '';
  bar.classList.toggle('hidden', !acts.length);
  for (const a of acts) {
    bar.append(el('button', { class: a.danger ? 'danger' : '', onclick: () => doAction(a.key) }, el('span', {}, a.icon), a.label));
  }
}

async function contextMenu() {
  const acts = actionsFor(sel);
  if (!acts.length) return;
  const v = await menuDialog('Photo options', acts.map((a) => ({ label: `${a.icon}  ${a.label}`, value: a.key, danger: a.danger })));
  if (v) doAction(v);
}

export function doAction(key) {
  if (!sel || !selExists(sel)) return;
  const s = sel;
  switch (key) {
    case 'add': pickPhotos({ slot: s.i }); break;
    case 'replace': pickPhotos(s.kind === 'cell' ? { slot: s.i, single: true } : { free: s.i, single: true }); break;
    case 'edit': openPanel('edit'); break;
    case 'edittext': openPanel('text'); break;
    case 'shape': openPanel('shape'); break;
    case 'crop': {
      const ph = photoOf(s);
      if (ph) openCrop(ph, (crop) => {
        ph.crop = crop;
        for (const c of P.cells) if (c.photoId === ph.id) { c.px = 0.5; c.py = 0.5; c.zoom = 1; }
        for (const it of P.free) if (it.photoId === ph.id) fitFreeToPhoto(it, ph);
        commit();
        requestDraw();
      });
      break;
    }
    case 'fit': { const c = P.cells[s.i]; c.px = 0.5; c.py = 0.5; c.zoom = 1; commit(); break; }
    case 'free': {
      // switch to Freestyle, keeping every photo where it is, and keep this photo selected
      let idx = 0;
      for (let j = 0; j < s.i; j++) if (P.cells[j] && P.cells[j].photoId) idx++;
      setMode('free');
      sel = P.free[idx] ? { kind: 'free', i: idx } : null;
      commit();
      toast('Freestyle on: drag any photo anywhere. Layout tab → Layout to go back.', 4500);
      break;
    }
    case 'inside': panInside = !panInside; updateSelBar(); toast(panInside ? 'Drag to move the photo inside its frame' : 'Drag to move the frame'); break;
    case 'front': case 'back': {
      const arr = s.kind === 'ov' ? P.overlays : P.free;
      const [it] = arr.splice(s.i, 1);
      if (key === 'front') arr.push(it); else arr.unshift(it);
      sel = { kind: s.kind, i: key === 'front' ? arr.length - 1 : 0 };
      commit();
      break;
    }
    case 'dup': {
      const arr = s.kind === 'ov' ? P.overlays : P.free;
      const c = JSON.parse(JSON.stringify(arr[s.i]));
      c.x += mm() * 0.04; c.y += mm() * 0.04;
      if (c.id) c.id = uid();
      arr.push(c);
      sel = { kind: s.kind, i: arr.length - 1 };
      commit();
      break;
    }
    case 'delete':
      if (s.kind === 'cell') { Object.assign(P.cells[s.i], { photoId: null, px: 0.5, py: 0.5, zoom: 1 }); }
      else if (s.kind === 'free') { P.free.splice(s.i, 1); sel = null; }
      else { P.overlays.splice(s.i, 1); sel = null; }
      commit();
      break;
  }
  refreshUI();
}

// ================= panels =================
export function openPanel(name) {
  panelName = name;
  $('#panel').classList.remove('hidden');
  for (const b of document.querySelectorAll('#toolbar button')) b.classList.toggle('on', b.dataset.panel === name);
  renderPanel(name);
  requestDraw();
}
export function closePanel() {
  panelName = null;
  $('#panel').classList.add('hidden');
  for (const b of document.querySelectorAll('#toolbar button')) b.classList.remove('on');
  if (P) requestDraw();
}
export function refreshUI() {
  updateSelBar();
  if (panelName) renderPanel(panelName);
  requestDraw();
}
export function setPanelTitle(t) { $('#panelTitle').textContent = t; }

// ================= adding photos =================
let pendingTarget = null;
export function pickPhotos(target = null) {
  pendingTarget = target;
  const inp = $('#fileInput');
  inp.multiple = !(target && target.single);
  inp.click();
}

function usedIds() {
  const s = new Set();
  if (P.mode === 'free') P.free.forEach((it) => it.photoId && s.add(it.photoId));
  else P.cells.forEach((c) => c.photoId && s.add(c.photoId));
  return s;
}
export const isUsed = (id) => usedIds().has(id);

export async function addFiles(files, target) {
  if (!P) return;
  const pid = P.id;
  busy('Adding photos…');
  const res = await importFiles(files, pid, (i, n) => busy(`Adding photos… ${i} / ${n}`));
  busy(false);
  if (!P || P.id !== pid) return;
  const ids = [];
  for (const a of res.added) { P.photos.push(newPhoto(a)); ids.push(a.id); }
  if (ids.length) {
    if (target && target.bg) {
      const old = P.bgPhoto;
      P.bgPhoto = { photoId: ids.shift(), blur: old ? old.blur : 35, dim: old ? old.dim : 15, px: 0.5, py: 0.5, zoom: 1 };
      bgCache.key = null;
    } else if (target && target.slot != null && P.cells[target.slot]) {
      Object.assign(P.cells[target.slot], { photoId: ids.shift(), px: 0.5, py: 0.5, zoom: 1 });
    } else if (target && target.free != null && P.free[target.free]) {
      const it = P.free[target.free];
      it.photoId = ids.shift();
      fitFreeToPhoto(it, P.photos.find((p) => p.id === it.photoId));
    }
    if (ids.length) placePhotos(ids);
    commit();
  }
  refreshUI();
  if (res.failed.length) {
    const names = res.failed.slice(0, 5).join(', ') + (res.failed.length > 5 ? ` and ${res.failed.length - 5} more` : '');
    alertDialog('Some photos could not be opened',
      `${res.failed.length} photo(s) failed to load: ${names}. The file may be damaged or in an unsupported format (for example HEIC). Try saving it as JPG or PNG.`);
  } else if (res.added.length) toast(`${res.added.length} photo(s) added`);
}

// put photos into empty cells; if they don't fit, build a bigger grid automatically
export function placePhotos(ids) {
  if (P.mode === 'free') {
    for (const id of ids) addFreeItem(id);
    return;
  }
  const rest = [];
  for (const id of ids) {
    const c = P.cells.find((x) => !x.photoId);
    if (c) Object.assign(c, { photoId: id, px: 0.5, py: 0.5, zoom: 1 }); else rest.push(id);
  }
  if (rest.length) {
    const order = P.cells.map((c) => c.photoId).filter(Boolean).concat(rest);
    applyLayout(autoGrid(order.length, P.W, P.H), order);
    toast(`Layout changed to fit ${order.length} photos`);
  }
}

export function addFreeItem(photoId) {
  const ph = P.photos.find((p) => p.id === photoId);
  const m = mm();
  const n = P.free.length;
  const it = { photoId, x: P.W / 2 + ((n % 6) - 2.5) * m * 0.05, y: P.H / 2 + ((n % 6) - 2.5) * m * 0.05, w: m * 0.4, h: m * 0.4, rot: 0, px: 0.5, py: 0.5, zoom: 1, shape: 'rect' };
  if (ph) fitFreeToPhoto(it, ph);
  P.free.push(it);
}

function fitFreeToPhoto(it, ph) {
  if (!ph) return;
  const { cw, ch } = effSize(ph);
  const area = it.w * it.h;
  const a = cw / ch;
  it.w = Math.sqrt(area * a);
  it.h = Math.sqrt(area / a);
  it.px = 0.5; it.py = 0.5; it.zoom = 1;
}

// ================= layouts / mode =================
function leafShapes(preset) {
  const shapes = [];
  (function walk(n) { if (n.t === 'l') shapes[n.i] = n.shape || 'rect'; else n.c.forEach(walk); })(preset.tree);
  for (const f of preset.floats || []) shapes[f.i] = f.shape || 'rect';
  return shapes;
}

export function applyLayout(preset, order) {
  if (!order) {
    const used = P.mode === 'free' ? P.free.map((it) => it.photoId) : P.cells.map((c) => c.photoId);
    order = used.filter(Boolean);
    for (const ph of P.photos) if (!order.includes(ph.id)) order.push(ph.id);
  }
  const old = P.mode === 'grid' ? P.cells : [];
  const shapes = leafShapes(preset);
  P.mode = 'grid';
  P.tree = JSON.parse(JSON.stringify(preset.tree));
  numberTree(P.tree);
  P.floats = JSON.parse(JSON.stringify(preset.floats || []));
  P.cells = Array.from({ length: preset.count }, (_, i) => {
    const c = newCell(shapes[i]);
    c.photoId = order[i] || null;
    const prev = old.find((o) => o.photoId && o.photoId === c.photoId);
    if (prev) { c.px = prev.px; c.py = prev.py; c.zoom = prev.zoom; }
    return c;
  });
  sel = null;
}

export function setMode(mode) {
  if (P.mode === mode) return;
  if (mode === 'free') {
    const geo = computeGrid(P);
    P.free = [];
    for (const c of geo.cells) {
      if (!c) continue;
      const cell = P.cells[c.i];
      if (!cell.photoId) continue;
      const b = shapeBox(cell.shape, c);
      P.free.push({ photoId: cell.photoId, x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h, rot: 0, px: cell.px, py: cell.py, zoom: cell.zoom, shape: cell.shape });
    }
    P.mode = 'free';
  } else {
    const order = P.free.map((it) => it.photoId).filter(Boolean);
    const slots = P.cells.length;
    if (order.length <= slots && slots > 0) {
      P.mode = 'grid';
      P.cells.forEach((c, i) => Object.assign(c, { photoId: order[i] || null, px: 0.5, py: 0.5, zoom: 1 }));
    } else applyLayout(autoGrid(Math.max(1, order.length), P.W, P.H), order);
    P.mode = 'grid';
  }
  sel = null;
  panInside = false;
}

export function setSize(W, H, key) {
  const sx = W / P.W, sy = H / P.H;
  const sm = Math.min(W, H) / mm();
  for (const it of P.free) { it.x *= sx; it.y *= sy; it.w *= sm; it.h *= sm; }
  for (const o of P.overlays) { o.x *= sx; o.y *= sy; o.size *= sm; }
  P.W = Math.round(W);
  P.H = Math.round(H);
  P.sizeKey = key;
  bgCache.key = null;
  fit();
}

// remove a photo from the project completely
export async function removePhoto(id) {
  P.photos = P.photos.filter((p) => p.id !== id);
  for (const c of P.cells) if (c.photoId === id) Object.assign(c, { photoId: null, px: 0.5, py: 0.5, zoom: 1 });
  P.free = P.free.filter((it) => it.photoId !== id);
  if (P.bgPhoto && P.bgPhoto.photoId === id) P.bgPhoto = null;
  sel = null;
  commit();
  refreshUI();
  // keep the file until the project is deleted so Undo still works
}

export function addOverlay(o) {
  P.overlays.push(o);
  sel = { kind: 'ov', i: P.overlays.length - 1 };
  commit();
  refreshUI();
}

export function invalidateBg() { bgCache.key = null; }
export { canvasToBlob };
