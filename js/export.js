// Export: render at full quality, then save to the device or share
import { el, busy, showModal, alertDialog, canvasToBlob, toast } from './util.js';
import { renderForExport } from './render.js';
import { loadFull } from './photos.js';

const MAX_PIXELS = 60e6;  // safety limit for phones
const MAX_SIDE = 16000;
let lastFormat = 'jpg';
let lastScale = 1;

export async function openExport(P) {
  const scales = [
    { v: 1, label: 'Normal' },
    { v: 2, label: 'Large (sharper, good for many small photos)' },
    { v: 3, label: 'Extra large (best for printing)' }
  ].map((s) => {
    let f = s.v;
    const px = P.W * P.H * f * f;
    if (px > MAX_PIXELS) f = Math.sqrt(MAX_PIXELS / (P.W * P.H));
    f = Math.min(f, MAX_SIDE / Math.max(P.W, P.H));
    return { ...s, f, W: Math.round(P.W * f), H: Math.round(P.H * f) };
  }).filter((s, i, arr) => i === 0 || s.f > arr[i - 1].f + 0.05);

  let fmt = lastFormat;
  let scale = scales.find((s) => s.v === lastScale) || scales[0];
  const body = el('div', {});
  const fmtRow = el('div', { class: 'seg' });
  const drawFmt = () => {
    fmtRow.innerHTML = '';
    for (const f of [{ v: 'jpg', l: 'JPG (smaller file)' }, { v: 'png', l: 'PNG (best quality)' }]) {
      fmtRow.append(el('button', { class: fmt === f.v ? 'on' : '', onclick: () => { fmt = f.v; drawFmt(); } }, f.l));
    }
  };
  drawFmt();
  const sizes = el('div', { class: 'export-size' });
  for (const s of scales) {
    const r = el('input', { type: 'radio', name: 'exsize', checked: s === scale });
    r.addEventListener('change', () => { scale = s; });
    sizes.append(el('label', {}, r, el('div', {}, el('b', {}, s.label), el('div', { class: 'small muted' }, `${s.W} × ${s.H} px`))));
  }
  body.append(el('div', { class: 'field-title' }, 'Format'), fmtRow, el('div', { class: 'field-title' }, 'Size'), sizes);

  const go = await showModal({
    title: 'Save image', body,
    buttons: [{ label: 'Cancel', cls: 'ghost', value: false }, { label: '✓ Create image', cls: 'primary', value: true }]
  });
  if (!go) return;
  lastFormat = fmt;
  lastScale = scale.v;

  busy('Creating image…');
  let blob = null;
  try {
    const c = document.createElement('canvas');
    c.width = scale.W;
    c.height = scale.H;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    await renderForExport(ctx, P, scale.f, loadFull, {
      onProgress: (i, n) => busy(`Preparing full-size photos… ${i} / ${n}`)
    });
    busy('Saving image…');
    blob = await canvasToBlob(c, fmt === 'png' ? 'image/png' : 'image/jpeg', 0.93);
    c.width = c.height = 1; // free memory
  } catch (e) {
    console.error(e);
  }
  busy(false);
  if (!blob) {
    alertDialog('Could not create the image', 'This size is too large for this device. Please try a smaller size.');
    return;
  }

  const name = `${(P.name || 'collage').replace(/[\\/:*?"<>|]+/g, '').trim() || 'collage'}-${new Date().toISOString().slice(0, 10)}.${fmt}`;
  const file = new File([blob], name, { type: blob.type });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  const mb = (blob.size / 1048576).toFixed(1);
  const choice = await showModal({
    title: '✓ Image ready',
    body: `${scale.W} × ${scale.H} px · ${mb} MB`,
    buttons: [
      { label: 'Close', cls: 'ghost', value: null },
      canShare ? { label: '📤 Share', cls: '', value: 'share' } : null,
      { label: '💾 Save to device', cls: 'primary', value: 'save' }
    ].filter(Boolean)
  });
  if (choice === 'save') download(blob, name);
  if (choice === 'share') {
    try { await navigator.share({ files: [file], title: P.name || 'Collage' }); } catch (e) {
      if (e && e.name !== 'AbortError') { toast('Sharing failed, saving instead'); download(blob, name); }
    }
  }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast('Saved: ' + name + ' (check your Downloads folder)', 4000);
}
