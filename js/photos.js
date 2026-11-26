// Photos: importing, small previews for editing, full size for export
import * as db from './db.js';
import { uid, canvasToBlob, withTimeout, sleep } from './util.js';

const PREVIEW_MAX = 1024;
const cache = new Map(); // id -> {img, url} | {loading:true} | {error:true}
const queue = [];
let active = 0;
let onReady = () => {};

export function setOnReady(fn) { onReady = fn; }

export function newPhoto(a) {
  return {
    id: a.id, w: a.w, h: a.h,
    bright: 1, contrast: 1, sat: 1, filter: 'none',
    rot: 0, flipX: false, flipY: false,
    crop: { x: 0, y: 0, w: 1, h: 1 }
  };
}

// Returns the preview image if ready, otherwise starts loading it and returns null
// `need` = how many screen pixels the photo will cover; small boxes get a tiny copy (much faster with 100 photos)
const THUMB = 320;
export function getPreview(id, need) {
  const c = cache.get(id);
  if (c && c.img) {
    if (need && need < THUMB * 0.9 && Math.max(c.img.naturalWidth, c.img.naturalHeight) > THUMB) {
      if (!c.thumb) {
        const s = THUMB / Math.max(c.img.naturalWidth, c.img.naturalHeight);
        const t = document.createElement('canvas');
        t.width = Math.max(1, Math.round(c.img.naturalWidth * s));
        t.height = Math.max(1, Math.round(c.img.naturalHeight * s));
        t.getContext('2d').drawImage(c.img, 0, 0, t.width, t.height);
        c.thumb = t;
      }
      return c.thumb;
    }
    return c.img;
  }
  if (!c) {
    cache.set(id, { loading: true });
    queue.push(id);
    pump();
  }
  return null;
}
export const previewURL = (id) => { const c = cache.get(id); return c && c.url; };
export const isBroken = (id) => { const c = cache.get(id); return !!(c && c.error); };

function pump() {
  while (active < 4 && queue.length) {
    const id = queue.shift();
    active++;
    loadPreview(id).finally(() => { active--; pump(); });
  }
}

async function loadPreview(id) {
  try {
    const rec = await db.getImage(id);
    if (!rec || !rec.preview) throw new Error('missing');
    const url = URL.createObjectURL(rec.preview);
    const img = new Image();
    img.src = url;
    await withTimeout(img.decode(), 20000);
    if (!cache.has(id)) { URL.revokeObjectURL(url); return; } // cache was cleared meanwhile
    cache.set(id, { img, url });
  } catch (e) {
    cache.set(id, { error: true });
  }
  onReady(id);
}

export function clearCache() {
  for (const c of cache.values()) if (c.url) URL.revokeObjectURL(c.url);
  cache.clear();
  queue.length = 0;
}

const IMG_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i;

// Imports picked files. Never throws: broken files are reported in `failed`.
export async function importFiles(files, projectId, onProgress) {
  const added = [], failed = [];
  const list = Array.from(files);
  for (let i = 0; i < list.length; i++) {
    const file = list[i];
    onProgress && onProgress(i + 1, list.length);
    try {
      if (!(file.type || '').startsWith('image/') && !IMG_EXT.test(file.name || '')) throw new Error('not image');
      const bmp = await withTimeout(createImageBitmap(file), 30000);
      const w = bmp.width, h = bmp.height;
      if (!w || !h) throw new Error('empty');
      const sc = Math.min(1, PREVIEW_MAX / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * sc));
      c.height = Math.max(1, Math.round(h * sc));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      let preview = await canvasToBlob(c, 'image/webp', 0.86);
      if (!preview || preview.type !== 'image/webp') preview = await canvasToBlob(c, 'image/jpeg', 0.86);
      if (!preview) throw new Error('preview');
      const id = uid();
      await db.putImage({ id, projectId, full: file, preview, w, h, name: file.name || '' });
      const url = URL.createObjectURL(preview);
      const img = new Image();
      img.src = url;
      await img.decode().catch(() => {});
      cache.set(id, { img, url });
      added.push({ id, w, h });
    } catch (e) {
      console.warn('import failed', file && file.name, e);
      failed.push((file && file.name) || 'photo');
    }
    await sleep(0); // let the screen update — never freeze
  }
  return { added, failed };
}

// Full-size photo for export, decoded one at a time and shrunk to the size really needed
export async function loadFull(id, scale = 1) {
  const rec = await db.getImage(id);
  if (!rec) return null;
  let bmp = null;
  try { bmp = await withTimeout(createImageBitmap(rec.full), 60000); } catch (e) {
    try { bmp = await createImageBitmap(rec.preview); } catch (e2) { return null; }
  }
  if (scale >= 0.98 || bmp.width <= 64) return bmp;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const cx = c.getContext('2d');
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}
