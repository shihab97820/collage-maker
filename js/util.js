// ছোট ছোট সাহায্যকারী ফাংশন
export const $ = (s, el = document) => el.querySelector(s);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return e;
}

const BN = '০১২৩৪৫৬৭৮৯';
export const bn = (n) => String(n).replace(/\d/g, (d) => BN[d]);

export function fmtDate(t) {
  try {
    return new Date(t).toLocaleString('bn-BD', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  } catch (e) { return new Date(t).toLocaleString(); }
}

let toastTimer = null;
export function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

export function busy(text) {
  const b = $('#busy');
  if (text === false) { b.classList.add('hidden'); return; }
  $('#busyText').textContent = text || 'অপেক্ষা করুন…';
  b.classList.remove('hidden');
}

// ---------- ডায়ালগ ----------
let modalResolve = null;
export const isModalOpen = () => !$('#modal').classList.contains('hidden');

export function showModal({ title, body, buttons = [] }) {
  closeModal(null);
  $('#modalTitle').textContent = title || '';
  const mb = $('#modalBody');
  mb.innerHTML = '';
  if (typeof body === 'string') mb.append(el('p', {}, body));
  else if (body) mb.append(body);
  const bb = $('#modalBtns');
  bb.innerHTML = '';
  for (const b of buttons) {
    bb.append(el('button', { class: 'btn ' + (b.cls || ''), onclick: () => closeModal(b.value) }, b.label));
  }
  $('#modal').classList.remove('hidden');
  return new Promise((res) => { modalResolve = res; });
}

export function closeModal(value = null) {
  $('#modal').classList.add('hidden');
  const r = modalResolve;
  modalResolve = null;
  if (r) r(value);
}

export function confirmDialog(title, msg, okLabel = 'হ্যাঁ', danger = false) {
  return showModal({
    title, body: msg,
    buttons: [{ label: 'না', cls: 'ghost', value: false }, { label: okLabel, cls: danger ? 'danger' : 'primary', value: true }]
  }).then((v) => v === true);
}

export function alertDialog(title, msg) {
  return showModal({ title, body: msg, buttons: [{ label: 'ঠিক আছে', cls: 'primary', value: true }] });
}

export function menuDialog(title, items) {
  const list = el('div', { class: 'menu-list' });
  for (const it of items) {
    list.append(el('button', { class: it.danger ? 'danger' : '', onclick: () => closeModal(it.value) }, it.label));
  }
  return showModal({ title, body: list, buttons: [{ label: 'বন্ধ', cls: 'ghost', value: null }] });
}

export function canvasToBlob(c, type = 'image/jpeg', q = 0.9) {
  return new Promise((resolve) => {
    try { c.toBlob((b) => resolve(b), type, q); } catch (e) { resolve(null); }
  });
}

export function debounce(fn, ms) {
  let t = null;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = () => { if (t) { clearTimeout(t); t = null; fn(); } };
  return d;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function withTimeout(p, ms, msg = 'timeout') {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}
