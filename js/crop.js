// Crop screen: choose which part of a photo to keep
import { $, el, clamp } from './util.js';
import { getPreview } from './photos.js';
import { effSize } from './render.js';

let state = null; // {ph, crop, onDone, ratio, s, dpr}
const canvas = $('#cropCanvas');
const ctx = canvas.getContext('2d');

const RATIOS = [
  { label: 'Free', value: 0 }, { label: '1:1', value: 1 }, { label: '4:3', value: 4 / 3 }, { label: '3:4', value: 3 / 4 },
  { label: '16:9', value: 16 / 9 }, { label: '9:16', value: 9 / 16 }, { label: 'Full photo', value: -1 }
];

export const isCropOpen = () => !!state;

export function openCrop(ph, onDone) {
  const img = getPreview(ph.id);
  if (!img) return;
  state = { ph, img, crop: { ...(ph.crop || { x: 0, y: 0, w: 1, h: 1 }) }, onDone, ratio: 0 };
  $('#editor').classList.remove('active');
  $('#crop').classList.add('active');
  renderRatios();
  requestAnimationFrame(layout);
}

export function closeCrop(apply = false) {
  if (!state) return;
  const s = state;
  state = null;
  $('#crop').classList.remove('active');
  $('#editor').classList.add('active');
  if (apply) s.onDone(s.crop);
}

$('#cropCancel').addEventListener('click', () => closeCrop(false));
$('#cropDone').addEventListener('click', () => closeCrop(true));
window.addEventListener('resize', () => { if (state) layout(); });

function renderRatios() {
  const box = $('#cropRatios');
  box.innerHTML = '';
  for (const r of RATIOS) {
    box.append(el('button', {
      class: 'chip' + (state.ratio === r.value ? ' on' : ''),
      onclick: () => {
        if (r.value === -1) { state.crop = { x: 0, y: 0, w: 1, h: 1 }; state.ratio = 0; }
        else { state.ratio = r.value; if (r.value) applyRatio(); }
        renderRatios();
        draw();
      }
    }, r.label));
  }
}

function applyRatio() {
  const { Rw, Rh } = effSize({ ...state.ph, crop: undefined });
  const c = state.crop;
  const r = state.ratio;
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
  let wpx = c.w * Rw, hpx = c.h * Rh;
  if (wpx / hpx > r) wpx = hpx * r; else hpx = wpx / r;
  let w = wpx / Rw, h = hpx / Rh;
  if (w > 1) { h /= w; w = 1; }
  if (h > 1) { w /= h; h = 1; }
  state.crop = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

function layout() {
  if (!state) return;
  const st = $('#cropStage').getBoundingClientRect();
  const { Rw, Rh } = effSize({ ...state.ph, crop: undefined });
  const s = Math.min((st.width - 40) / Rw, (st.height - 40) / Rh);
  state.s = s;
  state.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.style.width = Rw * s + 'px';
  canvas.style.height = Rh * s + 'px';
  canvas.width = Math.round(Rw * s * state.dpr);
  canvas.height = Math.round(Rh * s * state.dpr);
  draw();
}

function draw() {
  if (!state) return;
  const { ph, img } = state;
  const { Rw, Rh } = effSize({ ...ph, crop: undefined });
  const K = state.s * state.dpr;
  const W = canvas.width, H = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.scale(K, K);
  ctx.translate(Rw / 2, Rh / 2);
  ctx.rotate(((ph.rot || 0) * Math.PI) / 180);
  ctx.scale(ph.flipX ? -1 : 1, ph.flipY ? -1 : 1);
  ctx.drawImage(img, -ph.w / 2, -ph.h / 2, ph.w, ph.h);
  ctx.restore();
  const c = state.crop;
  const x = c.x * W, y = c.y * H, w = c.w * W, h = c.h * H;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.rect(x, y, w, h);
  ctx.fill('evenodd');
  const d = state.dpr;
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 1 * d;
  for (let i = 1; i < 3; i++) {
    ctx.beginPath(); ctx.moveTo(x + (w * i) / 3, y); ctx.lineTo(x + (w * i) / 3, y + h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y + (h * i) / 3); ctx.lineTo(x + w, y + (h * i) / 3); ctx.stroke();
  }
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2.5 * d;
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = '#fff';
  for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) {
    ctx.beginPath(); ctx.arc(px, py, 9 * d, 0, Math.PI * 2); ctx.fill();
  }
}

// ---------- gestures ----------
let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  if (!state) return;
  canvas.setPointerCapture(e.pointerId);
  const r = canvas.getBoundingClientRect();
  const u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
  const c = state.crop;
  const tolU = (e.pointerType === 'touch' ? 28 : 16) / r.width, tolV = (e.pointerType === 'touch' ? 28 : 16) / r.height;
  const corners = [[c.x, c.y], [c.x + c.w, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]];
  const ci = corners.findIndex(([cx, cy]) => Math.abs(u - cx) < tolU && Math.abs(v - cy) < tolV);
  if (ci >= 0) {
    const opp = corners[(ci + 2) % 4];
    drag = { type: 'corner', fx: opp[0], fy: opp[1] };
  } else if (u >= c.x && u <= c.x + c.w && v >= c.y && v <= c.y + c.h) {
    drag = { type: 'move', u0: u, v0: v, c0: { ...c } };
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!state || !drag) return;
  const r = canvas.getBoundingClientRect();
  const u = clamp((e.clientX - r.left) / r.width, 0, 1), v = clamp((e.clientY - r.top) / r.height, 0, 1);
  if (drag.type === 'move') {
    const c0 = drag.c0;
    state.crop = { ...c0, x: clamp(c0.x + u - drag.u0, 0, 1 - c0.w), y: clamp(c0.y + v - drag.v0, 0, 1 - c0.h) };
  } else {
    let w = Math.max(0.05, Math.abs(u - drag.fx)), h = Math.max(0.05, Math.abs(v - drag.fy));
    if (state.ratio) {
      const { Rw, Rh } = effSize({ ...state.ph, crop: undefined });
      const rr = (state.ratio * Rh) / Rw; // ratio in normalized units
      if (w / h > rr) w = h * rr; else h = w / rr;
    }
    const sx = u < drag.fx ? -1 : 1, sy = v < drag.fy ? -1 : 1;
    let x = sx < 0 ? drag.fx - w : drag.fx, y = sy < 0 ? drag.fy - h : drag.fy;
    // keep inside the photo
    if (x < 0) { w += x; x = 0; } if (y < 0) { h += y; y = 0; }
    if (x + w > 1) w = 1 - x; if (y + h > 1) h = 1 - y;
    state.crop = { x, y, w: Math.max(0.05, w), h: Math.max(0.05, h) };
  }
  draw();
});
const end = () => { drag = null; };
canvas.addEventListener('pointerup', end);
canvas.addEventListener('pointercancel', end);
