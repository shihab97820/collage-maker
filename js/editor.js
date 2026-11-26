// (অস্থায়ী) এডিটর — পরের ধাপে পূর্ণ হবে
import { uid } from './util.js';
let ctx = null;
export function initEditor(c) { ctx = c; document.getElementById('btnBack').onclick = () => ctx.goHome(); }
export function newProject() {
  return { id: uid(), name: 'নতুন কোলাজ', created: Date.now(), updated: Date.now(), photos: [] };
}
export async function openProject(p) { document.getElementById('projName').value = p.name; }
export async function closeProject() {}
export function handleBack() { return false; }
