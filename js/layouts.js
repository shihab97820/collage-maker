// লেআউট: গাছের মতো গঠন। 'h' = পাশাপাশি, 'v' = উপরে-নিচে, 'l' = একটা ছবির ঘর।
// floats = উপরে ভাসমান গোল ঘর (যেমন মাঝখানে বড় বৃত্ত)।

const L = (shape) => ({ t: 'l', shape });
const H = (c, s) => ({ t: 'h', c, s: s || c.map(() => 1 / c.length) });
const V = (c, s) => ({ t: 'v', c, s: s || c.map(() => 1 / c.length) });
const C = 'circle';

// প্রতিটা ঘরে নম্বর বসায় (0,1,2…), ফেরত দেয় মোট ঘর
export function numberTree(tree) {
  let i = 0;
  (function walk(n) {
    if (n.t === 'l') n.i = i++;
    else n.c.forEach(walk);
  })(tree);
  return i;
}

function preset(tree, floats = []) {
  const n = numberTree(tree);
  floats.forEach((f, k) => { f.i = n + k; });
  return { tree, floats, count: n + floats.length };
}

const P = {
  2: () => [
    preset(H([L(), L()])),
    preset(V([L(), L()])),
    preset(H([L(), L()], [0.62, 0.38])),
    preset(H([L(C), L(C)])),
    preset(L(), [{ cx: 0.74, cy: 0.74, d: 0.4, shape: C }])
  ],
  3: () => [
    preset(H([L(), L(), L()])),
    preset(V([L(), L(), L()])),
    preset(H([L(), V([L(), L()])], [0.6, 0.4])),
    preset(V([L(), H([L(), L()])], [0.6, 0.4])),
    preset(H([V([L(), L()]), L()], [0.4, 0.6])),
    preset(V([L(), H([L(C), L(C)])], [0.55, 0.45])),
    preset(H([L(), L()]), [{ cx: 0.5, cy: 0.5, d: 0.42, shape: C }])
  ],
  4: () => [
    preset(V([H([L(), L()]), H([L(), L()])])),
    preset(H([L(), V([L(), L(), L()])], [0.62, 0.38])),
    preset(V([L(), H([L(), L(), L()])], [0.62, 0.38])),
    preset(H([L(), L(), L(), L()])),
    preset(V([H([L(C), L(C)]), H([L(C), L(C)])])),
    preset(V([H([L(), L()]), L()]), [{ cx: 0.5, cy: 0.5, d: 0.4, shape: C }])
  ],
  5: () => [
    preset(V([H([L(), L()]), H([L(), L(), L()])], [0.55, 0.45])),
    preset(H([V([L(), L()]), L(), V([L(), L()])], [0.3, 0.4, 0.3])),
    preset(H([L(), V([L(), L(), L(), L()])], [0.6, 0.4])),
    preset(V([H([L(), L()]), H([L(), L()])]), [{ cx: 0.5, cy: 0.5, d: 0.4, shape: C }]),
    preset(V([L(), H([L(C), L(C), L(C), L(C)])], [0.68, 0.32]))
  ],
  6: () => [
    preset(V([H([L(), L(), L()]), H([L(), L(), L()])])),
    preset(V([H([L(), L()]), H([L(), L()]), H([L(), L()])])),
    preset(V([H([L(), L()], [0.62, 0.38]), H([L(), L(), L(), L()])], [0.6, 0.4])),
    preset(H([L(), V([L(), L(), L(), L(), L()])], [0.62, 0.38])),
    preset(V([H([L(C), L(C), L(C)]), H([L(C), L(C), L(C)])])),
    preset(V([H([L(), L(), L()]), H([L(), L()])]), [{ cx: 0.5, cy: 0.5, d: 0.36, shape: C }])
  ]
};

export function presetsFor(n) { return P[n] ? P[n]() : []; }

// যেকোনো সংখ্যার জন্য সুন্দর গ্রিড (W/H = ক্যানভাসের অনুপাত)
export function autoGrid(n, W, HH) {
  n = Math.max(1, Math.floor(n));
  const aspect = W / HH;
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellA = (W / cols) / (HH / rows); // ঘরের অনুপাত, 1 হলে বর্গ
    const empty = rows * cols - n;
    const score = Math.abs(Math.log(cellA)) + empty * 0.08 / Math.max(1, cols);
    if (!best || score < best.score) best = { cols, rows, score };
  }
  const { rows } = best;
  // সারিগুলোতে ছবি সমানভাবে ভাগ (যেমন 10 → 3,3,2,2)
  const base = Math.floor(n / rows), extra = n % rows;
  const rowNodes = [];
  for (let r = 0; r < rows; r++) {
    const k = base + (r < extra ? 1 : 0);
    rowNodes.push(k === 1 ? L() : H(Array.from({ length: k }, () => L())));
  }
  const tree = rows === 1 ? rowNodes[0] : V(rowNodes);
  void aspect;
  return preset(tree);
}

// ---------- জ্যামিতি: প্রতিটা ঘরের আয়তক্ষেত্র ও ডিভাইডার ----------
export function computeGrid(P) {
  const W = P.W, Hh = P.H, m = Math.min(W, Hh);
  const g = (P.style.gap / 1000) * m;
  const cells = [];
  const dividers = [];
  function walk(n, x, y, w, h) {
    if (n.t === 'l') { cells[n.i] = { i: n.i, x, y, w, h }; return; }
    const k = n.c.length;
    const horiz = n.t === 'h';
    const total = (horiz ? w : h) - g * (k - 1);
    let pos = horiz ? x : y;
    n.c.forEach((child, idx) => {
      const len = total * n.s[idx];
      if (horiz) walk(child, pos, y, len, h); else walk(child, x, pos, w, len);
      pos += len;
      if (idx < k - 1) {
        dividers.push(horiz
          ? { node: n, idx, dir: 'h', x: pos, y, w: g, h, total }
          : { node: n, idx, dir: 'v', x, y: pos, w, h: g, total });
        pos += g;
      }
    });
  }
  walk(P.tree, g, g, W - 2 * g, Hh - 2 * g);
  for (const f of P.floats || []) {
    const d = f.d * m;
    cells[f.i] = { i: f.i, x: f.cx * W - d / 2, y: f.cy * Hh - d / 2, w: d, h: d, float: true };
  }
  // cells the user moved/resized freely ("Move anywhere") keep their own box
  const pc = P.cells || [];
  for (const c of cells) {
    const box = c && pc[c.i] && pc[c.i].box;
    if (box) cells[c.i] = { i: c.i, x: box.x, y: box.y, w: box.w, h: box.h, float: c.float, moved: true, slot: { x: c.x, y: c.y, w: c.w, h: c.h } };
  }
  // drawing order: back → front (z, then floats above the grid, then index)
  const zOf = (c) => (pc[c.i] && pc[c.i].z != null ? pc[c.i].z : (c.float ? 1 : 0));
  const order = cells.filter(Boolean).sort((a2, b2) => zOf(a2) - zOf(b2) || a2.i - b2.i).map((c) => c.i);
  return { cells, dividers, gap: g, order };
}
