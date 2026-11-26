// অ্যাপের মূল ফাইল: স্ক্রিন বদল, Back বাটন, হোমের প্রজেক্ট তালিকা, আপডেট
import { $, el, toast, fmtDate, bn, uid, confirmDialog, menuDialog, showModal, closeModal, isModalOpen, busy } from './util.js';
import * as db from './db.js';
import { initEditor, openProject, closeProject, handleBack, newProject } from './editor.js';

let screen = 'home';

export function showScreen(name) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === name);
  screen = name;
}

// ---------------- Back বাটন ----------------
// history-তে সবসময় একটা বাড়তি ধাপ রাখা হয়, যাতে Back চাপলে অ্যাপ বন্ধ না হয়ে আমরা নিজেরা সামলাতে পারি।
let lastBackAt = 0;
let exitTimer = null;
function armHistory() {
  if (!history.state || !history.state.cm) history.pushState({ cm: 1 }, '');
}

window.addEventListener('popstate', () => {
  if (isModalOpen()) { closeModal(null); armHistory(); return; }
  if (screen !== 'home') {
    if (!handleBack()) goHome();
    armHistory();
    return;
  }
  // হোম: দুইবার Back চাপলে বের হবে
  const now = Date.now();
  if (now - lastBackAt < 2000) {
    clearTimeout(exitTimer);
    lastBackAt = 0;
    // এবার আর ধাপ যোগ করি না, তাই পরের Back-এ (বা এখনই) অ্যাপ বন্ধ হবে
    history.back();
    return;
  }
  lastBackAt = now;
  toast('Press Back again to exit');
  // ২ সেকেন্ডের মধ্যে আবার না চাপলে আগের মতো সুরক্ষা ফিরিয়ে আনি
  clearTimeout(exitTimer);
  exitTimer = setTimeout(() => { lastBackAt = 0; armHistory(); }, 2000);
});

export async function goHome() {
  await closeProject();
  showScreen('home');
  renderProjects();
}

// ---------------- হোম স্ক্রিন ----------------
async function renderProjects() {
  const list = $('#projectList');
  let projects = [];
  try { projects = await db.listProjects(); } catch (e) {
    toast('Could not load projects');
  }
  list.innerHTML = '';
  $('#emptyProjects').classList.toggle('hidden', projects.length > 0);
  for (const p of projects) {
    const n = (p.photos || []).length;
    const card = el('div', { class: 'proj-card' },
      el('div', { class: 'proj-thumb', style: p.thumb ? `background-image:url(${p.thumb})` : '' }),
      el('div', { class: 'proj-info' },
        el('b', {}, p.name || 'Collage'),
        el('span', {}, `${n} photo${n === 1 ? '' : 's'} · ${fmtDate(p.updated)}`)),
      el('div', { class: 'proj-actions' },
        el('button', { title: 'More', onclick: (e) => { e.stopPropagation(); projectMenu(p); } }, '⋮'))
    );
    card.addEventListener('click', () => openById(p.id));
    list.append(card);
  }
}

async function projectMenu(p) {
  const v = await menuDialog(p.name || 'Collage', [
    { label: '✏️ Open / Edit', value: 'open' },
    { label: '🔤 Rename', value: 'rename' },
    { label: '📄 Duplicate', value: 'copy' },
    { label: '🗑️ Delete', value: 'delete', danger: true }
  ]);
  if (v === 'open') openById(p.id);
  if (v === 'rename') {
    const inp = el('input', { type: 'text', value: p.name || '', style: 'width:100%' });
    const ok = await showModal({ title: 'New name', body: inp, buttons: [{ label: 'Cancel', cls: 'ghost', value: false }, { label: 'Save', cls: 'primary', value: true }] });
    if (ok && inp.value.trim()) {
      const full = await db.getProject(p.id);
      full.name = inp.value.trim();
      await db.putProject(full);
      renderProjects();
    }
  }
  if (v === 'copy') {
    busy('Duplicating…');
    try {
      const full = await db.getProject(p.id);
      const newId = uid();
      const idMap = {};
      let json = JSON.stringify(full);
      for (const ph of full.photos || []) {
        idMap[ph.id] = uid();
        json = json.split(ph.id).join(idMap[ph.id]);
      }
      const copy = JSON.parse(json);
      copy.id = newId;
      copy.name = (full.name || 'Collage') + ' (copy)';
      copy.created = copy.updated = Date.now();
      await db.copyImages(p.id, newId, idMap);
      await db.putProject(copy);
      toast('Copy created');
    } catch (e) { toast('Could not duplicate'); }
    busy(false);
    renderProjects();
  }
  if (v === 'delete') {
    const ok = await confirmDialog('Delete project?', `"${p.name || 'Collage'}" and all its photos will be removed from this device. This cannot be undone.`, 'Yes, delete', true);
    if (ok) {
      await db.deleteProject(p.id);
      toast('Deleted');
      renderProjects();
    }
  }
}

async function openById(id) {
  busy('Opening…');
  try {
    const p = await db.getProject(id);
    if (!p) throw new Error('missing');
    showScreen('editor');
    await openProject(p);
  } catch (e) {
    console.error(e);
    toast('Could not open the project');
    showScreen('home');
  }
  busy(false);
}

$('#btnNew').addEventListener('click', async () => {
  const p = newProject();
  await db.putProject(p);
  showScreen('editor');
  await openProject(p, { firstTime: true });
});

// ---------------- আপডেট (service worker) ----------------
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    toast('Update found, restarting…');
    // এডিটরে থাকলে কাজ সেভ করে তারপর রিলোড
    closeProject().finally(() => setTimeout(() => location.reload(), 600));
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60 * 1000);
  }).catch((e) => console.warn('SW register failed', e));
}

// ---------------- শুরু ----------------
history.replaceState({ base: 1 }, '');
armHistory();
initEditor({ goHome, showScreen });
renderProjects();
registerSW();
db.persist();
