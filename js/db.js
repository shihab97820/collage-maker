// IndexedDB: প্রজেক্ট আর ছবি ডিভাইসেই সেভ থাকে
const DB_NAME = 'collage-maker';
const DB_VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('images')) {
        const s = db.createObjectStore('images', { keyPath: 'id' });
        s.createIndex('projectId', 'projectId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  }));
}

export const putProject = (p) => tx('projects', 'readwrite', (s) => s.put(p));
export const getProject = (id) => tx('projects', 'readonly', (s) => s.get(id));
export const listProjects = () => tx('projects', 'readonly', (s) => s.getAll())
  .then((all) => (all || []).sort((a, b) => b.updated - a.updated));

export const putImage = (rec) => tx('images', 'readwrite', (s) => s.put(rec));
export const getImage = (id) => tx('images', 'readonly', (s) => s.get(id));
export const deleteImage = (id) => tx('images', 'readwrite', (s) => s.delete(id));

export async function deleteProject(id) {
  const db = await open();
  await new Promise((resolve, reject) => {
    const t = db.transaction(['projects', 'images'], 'readwrite');
    t.objectStore('projects').delete(id);
    const idx = t.objectStore('images').index('projectId');
    const cur = idx.openKeyCursor(IDBKeyRange.only(id));
    cur.onsuccess = () => {
      const c = cur.result;
      if (c) { t.objectStore('images').delete(c.primaryKey); c.continue(); }
    };
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

// সব ছবি কপি করে নতুন প্রজেক্টে (ডুপ্লিকেট করার জন্য)
export async function copyImages(fromId, toId, idMap) {
  const db = await open();
  const recs = await new Promise((resolve, reject) => {
    const t = db.transaction('images', 'readonly');
    const r = t.objectStore('images').index('projectId').getAll(IDBKeyRange.only(fromId));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  for (const rec of recs) {
    const nid = idMap[rec.id];
    if (nid) await putImage({ ...rec, id: nid, projectId: toId });
  }
}

export async function persist() {
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* ignore */ }
}
