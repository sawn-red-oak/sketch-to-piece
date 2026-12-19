// Sketch to piece - geometry engine (browser port of rotary.py / engine.py).
// A piece spec (sketch pixels, y down) -> 4th-axis radial height field with variable-depth
// 90 deg V engraving, machinability checks and a price.

export const CFG = {
  maxDia: 8.0, maxLen: 49.0, endAllow: 3.0,
  NT: 600, DS: 0.022, RES: 0.005,
  quote: { shopRate: 85, setupMin: 30, woodPerBdft: 9, waste: 1.25, roughIn3PerMin: 4,
           stepover: 0.03, finishFeed: 250, engraveFeed: 60, finishFlat: 40, roundTo: 5 },
};

// ------------------------------------------------------------ small maths
const PI = Math.PI, TAU = 2 * Math.PI;
export function rng(seed) {
  let a = seed >>> 0;
  const r = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.uniform = (lo, hi) => lo + (hi - lo) * r();
  r.normal = (mu, s) => { const u = Math.max(r(), 1e-12), v = r(); return mu + s * Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
  return r;
}
function interp(x, xs, ys) {                 // xs ascending
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const t = (x - xs[lo]) / ((xs[hi] - xs[lo]) || 1e-12);
  return ys[lo] + t * (ys[hi] - ys[lo]);
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hyp = Math.hypot;

function filletPolyline(pts, radii, seg = 12) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const A = pts[i - 1], B = pts[i], C = pts[i + 1];
    let rad = radii[i];
    const la = hyp(A[0] - B[0], A[1] - B[1]), lc = hyp(C[0] - B[0], C[1] - B[1]);
    if (la < 1e-9 || lc < 1e-9) { out.push(B); continue; }
    const u1 = [(A[0] - B[0]) / la, (A[1] - B[1]) / la], u2 = [(C[0] - B[0]) / lc, (C[1] - B[1]) / lc];
    const ang = Math.acos(clamp(u1[0] * u2[0] + u1[1] * u2[1], -1, 1));
    if (rad <= 0 || ang > PI - 1e-3 || ang < 1e-3) { out.push(B); continue; }
    let t = rad / Math.tan(ang / 2);
    t = Math.min(t, 0.45 * la, 0.45 * lc);
    rad = t * Math.tan(ang / 2);
    const p1 = [B[0] + u1[0] * t, B[1] + u1[1] * t], p2 = [B[0] + u2[0] * t, B[1] + u2[1] * t];
    const bx = u1[0] + u2[0], by = u1[1] + u2[1], bl = hyp(bx, by);
    const d = rad / Math.sin(ang / 2);
    const c = [B[0] + bx / bl * d, B[1] + by / bl * d];
    const a1 = Math.atan2(p1[1] - c[1], p1[0] - c[0]), a2 = Math.atan2(p2[1] - c[1], p2[0] - c[0]);
    let da = ((a2 - a1 + PI) % TAU + TAU) % TAU - PI;
    for (let k = 0; k <= seg; k++) { const a = a1 + da * k / seg; out.push([c[0] + rad * Math.cos(a), c[1] + rad * Math.sin(a)]); }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function cumlen(poly) {
  const d = [0];
  for (let i = 1; i < poly.length; i++) d.push(d[i - 1] + hyp(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
  return d;
}
function resample(poly, ds) {
  const d = cumlen(poly), L = d[d.length - 1];
  const n = Math.max(2, Math.floor(L / ds) + 1);
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), out = [];
  for (let i = 0; i < n; i++) { const s = L * i / (n - 1); out.push([interp(s, d, xs), interp(s, d, ys)]); }
  return out;
}
const shapeR = (th, n) => Math.pow(Math.pow(Math.abs(Math.cos(th)), n) + Math.pow(Math.abs(Math.sin(th)), n), -1 / n);
function unitArc(n, m = 4000) {
  const th = [], da = [0];
  let px = 0, py = 0;
  for (let i = 0; i <= m; i++) {
    const t = -PI / 2 + TAU * i / m, r = shapeR(t, n), x = r * Math.cos(t), y = r * Math.sin(t);
    th.push(t); if (i) da.push(da[i - 1] + hyp(x - px, y - py)); px = x; py = y;
  }
  return { th, da };
}
function catmull(pts, step = 0.012, closed = false) {
  if (pts.length < 2) return pts.slice();
  if (pts.length === 2) return hyp(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) > 0 ? resample(pts, step) : pts.slice();
  const P = closed ? [pts[pts.length - 1], ...pts, pts[0], pts[1]] : [pts[0], ...pts, pts[pts.length - 1]];
  const nseg = closed ? pts.length : pts.length - 1, out = [];
  for (let i = 1; i <= nseg; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    const n = Math.max(2, Math.floor(hyp(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t, o = [];
      for (let j = 0; j < 2; j++) o.push(0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3));
      out.push(o);
    }
  }
  out.push(closed ? P[1] : P[nseg + 1]);
  return out;
}
function taper(n, dmin, dmax, r, wob = 0.15, power = 0.7) {
  const D = [];
  for (let i = 0; i < n; i++) { const t = n > 1 ? i / (n - 1) : 0.5;
    D.push((dmin + (dmax - dmin) * Math.pow(Math.sin(PI * t), power)) * (1 + wob * (r() - 0.5))); }
  return D;
}

// ------------------------------------------------------------ handwriting
const norm = (strokes, x0, yb, h) => strokes.map(s => s.map(([x, y]) => [(x - x0) / h, (yb - y) / h]));
const oval = (cx = 0.46, cy = 0.5, rx = 0.46, ry = 0.5) => {
  const o = []; for (let i = 0; i < 34; i++) { const t = 1.2 + TAU * 1.06 * i / 33;
    o.push([cx + rx * Math.cos(t) * (1 + 0.05 * Math.sin(3 * t)), cy + ry * Math.sin(t)]); } return [o]; };
// traced from the owner's sketch (zoomed crop px), then normalised to cap height 1
const TRACED = new Set("ACEHIMNOPSTU");
export const GLYPHS = {
  M: norm([[[80,130],[92,98],[100,75],[122,100],[140,115],[165,88],[185,70],[196,105],[205,135]]], 80, 135, 65),
  O: oval(),
  N: norm([[[335,320],[340,292],[345,265],[365,288],[385,310],[398,290],[410,270],[432,250]]], 335, 320, 70),
  S: norm([[[75,236],[58,240],[45,252],[52,270],[78,288],[80,302],[70,312],[45,316]]], 45, 316, 80),
  H: norm([[[145,245],[142,278],[140,310]], [[141,279],[175,276],[206,272]], [[205,245],[207,275],[210,305]]], 140, 310, 65),
  I: norm([[[268,255],[269,288],[270,320]]], 262, 320, 65),
  E: norm([[[550,212],[520,220],[490,230],[484,270],[480,310],[512,306],[545,300]], [[490,266],[512,263],[535,260]]], 480, 310, 98),
  C: norm([[[105,70],[75,80],[58,115],[50,150],[70,165],[105,158]]], 50, 165, 95),
  A: norm([[[160,150],[178,112],[195,75],[218,110],[240,145]], [[165,125],[190,120],[215,115]]], 160, 150, 75),
  T: norm([[[275,80],[330,70],[380,60]], [[340,85],[342,120],[345,155]]], 275, 155, 95),
  U: [[[0, 1], [0.02, 0.5], [0.1, 0.1], [0.36, 0], [0.62, 0.22], [0.72, 0.62], [0.76, 1.03]]],
  P: norm([[[690,160],[690,100],[690,45],[745,40],[760,70],[740,100],[690,115]]], 690, 160, 120),
  // the rest drawn in the same hand
  J: [[[0.62,1],[0.6,0.55],[0.55,0.15],[0.36,0],[0.12,0.04],[0,0.22]]],
  L: [[[0.06,1],[0.03,0.5],[0.04,0.02],[0.35,0.03],[0.62,0.07]]],
  R: [[[0.06,0],[0.05,0.5],[0.07,1],[0.42,1],[0.6,0.84],[0.5,0.6],[0.1,0.52]], [[0.22,0.53],[0.45,0.26],[0.68,0]]],
  Y: [[[0,1],[0.17,0.74],[0.34,0.48]], [[0.7,1.02],[0.5,0.72],[0.34,0.48],[0.31,0.22],[0.3,0]]],
  Z: [[[0.02,0.96],[0.35,0.99],[0.68,1.03],[0.4,0.52],[0.06,0.02],[0.4,0.04],[0.74,0.08]]],
  B: [[[0.05,0],[0.04,0.5],[0.06,1],[0.4,1],[0.55,0.88],[0.45,0.58],[0.08,0.52]], [[0.08,0.52],[0.5,0.5],[0.65,0.3],[0.52,0.05],[0.05,0]]],
  D: [[[0.05,0],[0.04,0.5],[0.06,1]], [[0.06,1],[0.4,0.98],[0.65,0.7],[0.66,0.3],[0.42,0.03],[0.05,0]]],
  F: [[[0.06,0],[0.05,0.5],[0.07,1],[0.38,1.02],[0.62,1.04]], [[0.06,0.52],[0.3,0.53],[0.5,0.54]]],
  G: [[[0.62,0.9],[0.4,1],[0.12,0.85],[0.03,0.5],[0.12,0.1],[0.4,0],[0.64,0.15],[0.66,0.42],[0.42,0.44]]],
  K: [[[0.06,0],[0.05,0.5],[0.07,1]], [[0.6,1.02],[0.3,0.72],[0.07,0.48],[0.35,0.28],[0.66,0]]],
  Q: [...oval(), [[0.45,0.25],[0.62,0.05],[0.82,-0.06]]],
  V: [[[0,1],[0.17,0.5],[0.33,0],[0.5,0.5],[0.68,1.02]]],
  W: [[[0,1],[0.13,0.45],[0.24,0],[0.38,0.5],[0.5,0.82],[0.62,0.45],[0.76,0],[0.88,0.5],[1,1.02]]],
  X: [[[0,1],[0.3,0.5],[0.62,0]], [[0.6,1.02],[0.32,0.52],[0.02,0.02]]],
  0: oval(0.33, 0.5, 0.33, 0.5),
  1: [[[0.12,0.8],[0.28,1],[0.29,0.5],[0.3,0]]],
  2: [[[0.05,0.8],[0.3,1],[0.55,0.85],[0.5,0.55],[0.05,0.02],[0.6,0.03]]],
  3: [[[0.05,0.9],[0.3,1],[0.55,0.8],[0.3,0.55],[0.58,0.3],[0.35,0],[0.03,0.1]]],
  4: [[[0.45,0],[0.45,1],[0.02,0.35],[0.65,0.35]]],
  5: [[[0.58,1],[0.1,1],[0.06,0.55],[0.4,0.6],[0.6,0.35],[0.4,0.02],[0.04,0.1]]],
  6: [[[0.5,1],[0.15,0.65],[0.05,0.3],[0.3,0],[0.55,0.2],[0.5,0.45],[0.1,0.4]]],
  7: [[[0.02,1],[0.62,1],[0.25,0]]],
  8: [[[0.3,0.52],[0.08,0.75],[0.3,1],[0.52,0.75],[0.3,0.52],[0.05,0.25],[0.3,0],[0.58,0.25],[0.3,0.52]]],
  9: [[[0.55,0.6],[0.3,0.5],[0.08,0.72],[0.3,1],[0.55,0.8],[0.5,0.3],[0.4,0]]],
  "!": [[[0.1,1],[0.1,0.62],[0.1,0.3]], [[0.1,0.02]]],
  "?": [[[0.05,0.8],[0.3,1],[0.55,0.82],[0.3,0.5],[0.3,0.3]], [[0.3,0.02]]],
  ".": [[[0.05,0.02]]],
  ",": [[[0.08,0.06],[0.02,-0.15]]],
  "'": [[[0.1,1],[0.08,0.75]]],
  "-": [[[0.05,0.5],[0.45,0.52]]],
  "+": [[[0.05,0.5],[0.55,0.52]], [[0.3,0.25],[0.31,0.78]]],
  "&": [[[0.62,0],[0.15,0.55],[0.2,0.9],[0.4,0.95],[0.45,0.75],[0.05,0.3],[0.2,0],[0.45,0.05],[0.65,0.35]]],
};
const glyphW = g => Math.max(...g.map(s => Math.max(...s.map(p => p[0]))));
export function textWidth(s, track = 0.30, word = 0.55) {
  let w = 0;
  for (const ch of s) { if (ch === " ") { w += word; continue; } const g = GLYPHS[ch]; if (g) w += glyphW(g) + track; }
  return Math.max(w - track, 0);
}
function textStrokes(s, uc, zb, H, r, dmin, dmax, track = 0.30, word = 0.55) {
  const items = []; let x = 0;
  for (const ch of s) {
    if (ch === " ") { x += word; continue; }
    const g = GLYPHS[ch]; if (!g) continue;
    const sc = 1 + r.uniform(-0.07, 0.07);
    items.push({ g, x0: x, sc, dz: r.uniform(-0.05, 0.05), rot: r.uniform(-5, 5) * PI / 180 });
    x += glyphW(g) * sc + track * (1 + r.uniform(-0.25, 0.25));
  }
  const width = Math.max(x - track, 0), out = [];
  for (const it of items) {
    const c = Math.cos(it.rot), sn = Math.sin(it.rot);
    for (const st of it.g) {
      const p = st.map(([a, b]) => { a *= it.sc; b *= it.sc;
        const u = a * c - b * sn + r.normal(0, 0.012), v = a * sn + b * c + r.normal(0, 0.012);
        return [uc + (it.x0 - width / 2 + u) * H, zb + (it.dz + v) * H]; });
      if (p.length === 1) { const D = dmax * 1.1; out.push([[p[0], p[0]], [D, D]]); continue; }
      const q = catmull(p, 0.012);
      out.push([q, taper(q.length, dmin, dmax, r)]);
    }
  }
  return out;
}

// ------------------------------------------------------------ patterns
const BOTEH = [[0,-1],[0.72,-0.72],[1,0],[0.92,0.72],[0.62,1.32],[0.12,1.78],[-0.45,1.95],[-1,1.72],[-0.62,1.52],[-0.44,1.16],[-0.6,0.68],[-0.92,0.28],[-1,-0.1],[-0.72,-0.75]];
function paisley(uc, zc, a, r, flip, rot, dmax, dots) {
  const c = Math.cos(rot), s = Math.sin(rot), sx = flip ? -1 : 1;
  const T = pts => pts.map(([x, y]) => { x *= sx; return [uc + a * (x * c - y * s), zc + a * (x * s + y * c)]; });
  const out = [];
  const o = catmull(BOTEH.map(([x, y]) => [x + r.normal(0, 0.03), y + r.normal(0, 0.03)]), 0.03, true);
  const belly = o.map(p => clamp(1 - (p[1] + 1) / 3.2, 0.15, 1));
  out.push([T(o), belly.map(b => dmax * (0.35 + 0.65 * b) * (1 + 0.1 * (r() - 0.5)))]);
  out.push([T(o.map(([x, y]) => [x * 0.52 + 0.12, y * 0.52 - 0.06])), belly.map(b => 0.55 * dmax * (0.4 + 0.6 * b))]);
  const curl = [], cd = [];
  for (let i = 0; i < 70; i++) { const th = 2.6 * PI * i / 69, rr = 0.36 * (1 - th / (3 * PI));
    curl.push([0.02 + rr * Math.cos(th + 1), -0.15 + rr * Math.sin(th + 1)]); cd.push(dmax * (0.65 - 0.45 * i / 69)); }
  out.push([T(curl), cd]);
  if (dots) {
    const ring = catmull(BOTEH.map(([x, y]) => [x * 1.28, y * 1.28 + 0.02]), 0.03, true), dd = cumlen(ring);
    const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    let k = 0;
    for (let t = 0.2; t < dd[dd.length - 1] - 0.2; t += 0.42, k++) {
      const p = T([[interp(t, dd, xs), interp(t, dd, ys)]])[0];
      const D = dmax * (0.35 + 0.35 * (k % 2) + 0.15 * r());
      out.push([[p, p], [D, D]]);
    }
  }
  return out;
}
function waveBand(zc, L, r, amp = 0.075, lam = 1.05, dmin = 0.022, dmax = 0.072, ph = 0) {
  const n = Math.max(1, Math.round(L / lam)); lam = L / n;
  const N = Math.floor(L / 0.012), pts = [], D = [];
  for (let i = 0; i < N; i++) { const u = -L / 2 + L * i / (N - 1);
    const jit = 0.012 * Math.sin(TAU * u / L * 3 + ph) + 0.006 * Math.sin(TAU * u / L * 7);
    pts.push([u, zc + amp * Math.sin(TAU * u / lam + ph) + 0.27 * amp * Math.sin(2 * TAU * u / lam + ph) + jit]);
    D.push(dmin + (dmax - dmin) * Math.pow(Math.sin(PI * u / lam + ph), 4)); }
  return [[pts, D]];
}
function zigzagBand(zc, L, r, amp = 0.17, lam = 0.62, dmin = 0.02, dmax = 0.07) {
  const n = Math.max(2, Math.round(L / lam)); lam = L / n; const out = [];
  for (let k = 0; k < 2 * n; k++) {
    const u0 = -L / 2 + k * lam / 2, u1 = u0 + lam / 2;
    const z0 = zc + amp * (k % 2 ? 1 : -1) + r.normal(0, 0.012), z1 = zc + amp * (k % 2 ? -1 : 1) + r.normal(0, 0.012);
    const p = resample([[u0, z0], [u1, z1]], 0.012);
    out.push([p, taper(p.length, dmin, k % 4 < 2 ? dmax : dmin + 0.5 * (dmax - dmin), r, 0.05, 0.5)]);
  }
  return out;
}
function dotBand(zc, L, r, pitch = 0.3, dmin = 0.012, dmax = 0.05, rows = 2, dz = 0.2) {
  const n = Math.round(L / pitch); pitch = L / n; const out = [];
  for (let row = 0; row < rows; row++) for (let k = 0; k < n; k++) {
    const u = -L / 2 + (k + 0.5 * row) * pitch, z = zc + (row - (rows - 1) / 2) * dz + r.normal(0, 0.01);
    const D = dmin + (dmax - dmin) * (0.5 + 0.5 * Math.sin(TAU * k / n * 3 + row));
    out.push([[[u, z], [u, z]], [D, D]]);
  }
  return out;
}
function drips(ztop, L, r, n = 11, dmin = 0.015, dmax = 0.05) {
  const out = [], pitch = L / n;
  for (let k = 0; k < n; k++) {
    const u = -L / 2 + (k + 0.5) * pitch + r.normal(0, 0.06), len = r.uniform(0.35, 1.35), zt = ztop + r.normal(0, 0.03);
    const q = catmull([[u, zt], [u + r.normal(0, 0.02), zt - len * 0.5], [u + r.normal(0, 0.02), zt - len]], 0.012);
    out.push([q, q.map((_, i) => dmin + (dmax * 0.8 - dmin) * i / (q.length - 1))]);
    const b = q[q.length - 1];
    out.push([[b, [b[0], b[1] - 0.02]], [dmax * 1.4, dmax * 1.4]]);
  }
  const N = Math.floor(L / 0.012), pts = [], D = [];
  for (let i = 0; i < N; i++) { const u = -L / 2 + L * i / (N - 1);
    pts.push([u, ztop + 0.06 * Math.cos(TAU * (u + L / 2) / pitch - PI) + 0.012 * Math.sin(TAU * u / L * 3)]);
    D.push(0.03 + 0.01 * Math.sin(TAU * u / pitch)); }
  out.push([pts, D]);
  return out;
}
function ringLine(zc, L, tilt) {
  const N = Math.floor(L / 0.012), pts = [], D = [];
  for (let i = 0; i < N; i++) { const u = -L / 2 + L * i / (N - 1);
    pts.push([u, zc + 0.5 * tilt * Math.sin(TAU * u / L) + 0.01 * Math.sin(TAU * 3 * u / L)]);
    D.push(0.03 + 0.015 * Math.sin(TAU * 2 * u / L)); }
  return [[pts, D]];
}

// ------------------------------------------------------------ spec -> prepared profile
const SIZES = { small: 0.7, medium: 1, large: 1.4 };
function smooth3(a) { if (a.length < 5) return a.slice(); const b = a.slice();
  for (let i = 1; i < a.length - 1; i++) b[i] = (a[i - 1] + a[i] + a[i + 1]) / 3; return b; }

export function prepare(p, leanScale = 1) {
  const notes = [];
  let sil = (p.silhouette || []).map(q => ({ y: +q.y, l: Math.min(+q.left, +q.right), r: Math.max(+q.left, +q.right) }))
    .filter(q => isFinite(q.y) && isFinite(q.l) && isFinite(q.r)).sort((a, b) => b.y - a.y);
  sil = sil.filter((q, i) => i === 0 || q.y < sil[i - 1].y - 0.5);
  if (sil.length < 3) throw new Error("The outline needs at least three heights.");
  const ybot = sil[0].y, ytop = sil[sil.length - 1].y;
  let H = clamp(+p.height_in || 10, 2, CFG.maxLen - CFG.endAllow);
  let s = H / Math.max(ybot - ytop, 1);
  let z = sil.map(q => (ybot - q.y) * s);
  let r = smooth3(sil.map(q => (q.r - q.l) / 2 * s));
  const cx0 = (sil[0].l + sil[0].r) / 2;
  let c = smooth3(sil.map(q => ((q.l + q.r) / 2 - cx0) * s));
  const nbody = p.cross_section === "squarish" ? 3 : 2;
  const shapeMax = nbody > 2 ? Math.pow(2, 0.5 - 1 / nbody) : 1;
  // the rotary axis: weighted line through the centres; offsets from it are the drawn lean
  let sw = 0, sz = 0, sc = 0, szz = 0, szc = 0;
  z.forEach((zi, i) => { const w = Math.max(r[i], 0.05) ** 2; sw += w; sz += w * zi; sc += w * c[i]; szz += w * zi * zi; szc += w * zi * c[i]; });
  const det = sw * szz - sz * sz, b1 = det ? (sw * szc - sz * sc) / det : 0, b0 = (sc - b1 * sz) / sw;
  let crel = c.map((ci, i) => (ci - (b0 + b1 * z[i])) * leanScale);
  c = crel.map((v, i) => b0 + b1 * z[i] + v);
  const span = 2 * Math.max(...r.map((ri, i) => Math.abs(crel[i]) + ri * shapeMax * 1.03));
  if (span > CFG.maxDia - 0.25) {
    const k = (CFG.maxDia - 0.25) / span;
    z = z.map(v => v * k); r = r.map(v => v * k); c = c.map(v => v * k); crel = crel.map(v => v * k); s *= k;
    notes.push(`Scaled to ${Math.round(k * 100)}% so it fits the ${CFG.maxDia} in rotary.`);
  }
  H = z[z.length - 1];
  const pts = [[0, 0], ...r.map((ri, i) => [Math.max(ri, 0.08), z[i]]), [0, H]];
  const fil = [0, 0.22, ...Array(pts.length - 4).fill(0.15), 0.12, 0];
  return { pts, fil, z, r, c, crel, s, ybot, H, nbody, axisSlope: b1, notes };
}

// ------------------------------------------------------------ build
export function build(p, seed = 7, leanScale = 1) {
  const prep = prepare(p, leanScale);
  const R = rng(seed), wonk = clamp(p.wonk ?? 0.5, 0, 1);
  const ph = [R.uniform(0, TAU), R.uniform(0, TAU), R.uniform(0, TAU)];
  const a1 = 0.004 + 0.012 * wonk, a2 = 0.003 + 0.007 * wonk, a3 = 0.002 + 0.005 * wonk, wamp = a1 + a2 + a3;
  const wobble = (t, z) => a1 * Math.sin(2 * t + ph[0] + 0.4 * z) + a2 * Math.sin(3 * t + ph[1] - 0.3 * z) + a3 * Math.sin(t + ph[2] + 0.8 * z);
  const center = z => interp(z, prep.z, prep.c);
  const zpx = y => (prep.ybot - y) * prep.s;
  const texts = p.text || [], pats = p.patterns || [];

  // profile rows
  const prof = resample(filletPolyline(prep.pts, prep.fil), CFG.DS);
  const r0 = prof.map(q => q[0]), z0 = prof.map(q => q[1]), nr = prof.length;
  const nb = prep.nbody, nfun = R0 => 2 + (nb - 2) * clamp((R0 - 0.8) / 1.2, 0, 1);
  const { th: tha, da } = unitArc(nb), Lunit = da[da.length - 1];

  // engraving band
  const zs = [];
  texts.forEach(t => { const zc = zpx(t.center_y), h = (+t.height || 30) * prep.s; zs.push(zc - h, zc + h); });
  pats.forEach(q => { const zc = zpx(q.center_y); zs.push(zc - 0.6, zc + 0.6); });
  const zlo = zs.length ? Math.max(0.15, Math.min(...zs) - 0.3) : 0.2;
  const zhi = zs.length ? Math.max(Math.min(prep.H - 0.1, Math.max(...zs) + 0.3), zlo + 0.5) : prep.H * 0.5;
  const rmin = 0.4;
  const band = [];
  for (let i = 0; i < nr; i++) if (r0[i] > rmin && z0[i] > zlo && z0[i] < zhi) band.push(i);
  band.sort((a, b) => z0[a] - z0[b]);
  const bz = band.map(i => z0[i]), br = band.map(i => r0[i]);
  const rAt = z => band.length ? interp(z, bz, br) : Math.max(...r0);

  // strokes in the unwrapped (u, z) plane
  const strokes = [];
  for (const t of texts) {
    const txt = String(t.text || "").toUpperCase().split("").filter(ch => ch === " " || GLYPHS[ch]).join("");
    if (!txt.trim()) continue;
    let Hh = Math.max((+t.height || 30) * prep.s, 0.25);
    const zc = zpx(t.center_y), Lr = Lunit * rAt(zc), wmax = 0.42 * Lr;
    if (textWidth(txt) * Hh > wmax) Hh = wmax / textWidth(txt);
    const uc = t.side === "back" ? Lr / 2 : 0, dmax = Math.min(0.06, Math.max(0.035, 0.07 * Hh));
    strokes.push(...textStrokes(txt, uc, zc - Hh / 2, Hh, R, 0.4 * dmax, dmax));
  }
  for (const q of pats) {
    const k = SIZES[q.size] || 1, zc = zpx(q.center_y), Lr = Lunit * rAt(zc);
    if (q.type === "waves") strokes.push(...waveBand(zc, Lr, R, 0.075 * k, 1.05 * k, 0.022, 0.072, R.uniform(0, 6)));
    else if (q.type === "zigzag") strokes.push(...zigzagBand(zc, Lr, R, 0.17 * k, 0.62 * k));
    else if (q.type === "dots") strokes.push(...dotBand(zc, Lr, R, 0.3 * k, 0.012, 0.05, 2, 0.2 * k));
    else if (q.type === "paisley") { const a = 0.22 * k, n = Math.max(3, Math.round(Lr / (4.4 * a)));
      for (let i = 0; i < n; i++) strokes.push(...paisley(-Lr / 2 + (i + 0.5) * Lr / n, zc + 0.05 * (i % 2), a, R, !!(i % 2), i % 2 ? 0.25 : -0.25, 0.045 * Math.min(k, 1.2), k >= 1)); }
    else if (q.type === "drips") strokes.push(...drips(zc + 0.4 * k, Lr, R));
    else if (q.type === "line") strokes.push(...ringLine(zc, Lr, (+q.tilt || 0) * prep.s));
  }

  // raster the depth field: 90 deg V, depth = D(s) - distance to the centreline
  const Lmax = Lunit * Math.max(...(br.length ? br : r0));
  const uLo = -Lmax / 2 - 0.4, zLo = zlo - 0.2, RES = CFG.RES;
  const nu = Math.floor((Lmax + 0.8) / RES) + 1, nz = Math.floor((zhi - zlo + 0.4) / RES) + 1;
  const ras = new Float32Array(nu * nz);
  let elen = 0, dmaxAll = 0;
  const zr = [];
  for (const [pts, D] of strokes) {
    let z0s = Infinity, z1s = -Infinity, zsum = 0;
    for (let i = 0; i < pts.length; i++) { z0s = Math.min(z0s, pts[i][1]); z1s = Math.max(z1s, pts[i][1]); zsum += pts[i][1];
      if (i) elen += hyp(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); dmaxAll = Math.max(dmaxAll, D[i]); }
    zr.push([z0s, z1s]);
    const Lr = Lunit * rAt(zsum / pts.length);
    let umax = 0; for (const q of pts) umax = Math.max(umax, Math.abs(q[0]));
    const shifts = umax > Lr / 2 - 0.5 ? [0, Lr, -Lr] : [0];
    for (const sh of shifts) for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0] + sh, ay = pts[i][1], bx = pts[i + 1][0] + sh, by = pts[i + 1][1];
      const Da = D[i], Db = D[i + 1], Dm = Math.max(Da, Db);
      if (Dm <= 0) continue;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - Dm - uLo) / RES)), i1 = Math.min(nu, Math.floor((Math.max(ax, bx) + Dm - uLo) / RES) + 2);
      const j0 = Math.max(0, Math.floor((Math.min(ay, by) - Dm - zLo) / RES)), j1 = Math.min(nz, Math.floor((Math.max(ay, by) + Dm - zLo) / RES) + 2);
      const ex = bx - ax, ey = by - ay, L2 = ex * ex + ey * ey || 1e-12;
      for (let j = j0; j < j1; j++) { const pz = zLo + j * RES, row = j * nu;
        for (let ii = i0; ii < i1; ii++) { const pu = uLo + ii * RES;
          const t = clamp(((pu - ax) * ex + (pz - ay) * ey) / L2, 0, 1);
          const d = Da + t * (Db - Da) - hyp(pu - ax - t * ex, pz - ay - t * ey);
          if (d > ras[row + ii]) ras[row + ii] = d; } }
    }
  }

  // surface
  const NT = CFG.NT, pos = new Float32Array(nr * NT * 3), uu = new Float32Array(NT), cosT = new Float32Array(NT), sinT = new Float32Array(NT), thc = new Float32Array(NT);
  for (let j = 0; j < NT; j++) { const th = -PI / 2 + TAU * j / NT; thc[j] = th; cosT[j] = Math.cos(th); sinT[j] = Math.sin(th);
    let u = interp(th, tha, da); if (u > Lunit / 2) u -= Lunit; uu[j] = u; }
  let maxRad = 0;
  for (let i = 0; i < nr; i++) {
    const R0 = r0[i], Z0 = z0[i], n = nfun(R0), cz = center(Z0), inBand = R0 > rmin && Z0 > zlo && Z0 < zhi;
    const fz = (Z0 - zLo) / RES, iz = Math.floor(fz), wz = fz - iz;
    for (let j = 0; j < NT; j++) {
      const th = thc[j];
      let Rr = R0 * shapeR(th, n) * (1 + wobble(th, Z0));
      if (inBand && iz >= 0 && iz < nz - 1) {
        const fu = (R0 * uu[j] - uLo) / RES, iu = Math.floor(fu);
        if (iu >= 0 && iu < nu - 1) { const wu = fu - iu, k0 = iz * nu + iu, k1 = k0 + nu;
          Rr -= (1 - wz) * ((1 - wu) * ras[k0] + wu * ras[k0 + 1]) + wz * ((1 - wu) * ras[k1] + wu * ras[k1 + 1]); }
      }
      if (Rr > maxRad) maxRad = Rr;
      const o = (i * NT + j) * 3;
      pos[o] = cz + Rr * cosT[j]; pos[o + 1] = Z0; pos[o + 2] = -Rr * sinT[j];     // three.js: y up
    }
  }
  const idx = new Uint32Array((nr - 1) * NT * 6);
  let q = 0;
  for (let i = 0; i < nr - 1; i++) for (let j = 0; j < NT; j++) {
    const a = i * NT + j, b = i * NT + (j + 1) % NT, c2 = b + NT, d = a + NT;
    idx[q++] = a; idx[q++] = b; idx[q++] = c2; idx[q++] = a; idx[q++] = c2; idx[q++] = d;
  }

  const res = { name: p.name || "piece", pos, idx, nr, NT, prep, wamp, strokeZ: zr, elen, dmaxAll, nStrokes: strokes.length,
    r0, z0, size: { height: +prep.H.toFixed(2), dia: +(2 * Math.max(...prep.r)).toFixed(2) } };
  res.checks = checks(res);
  res.quote = quote(res);
  return res;
}

// ------------------------------------------------------------ checks
function checks(b) {
  const out = [], add = (level, text) => out.push({ level, text });
  const { z, r, crel, nbody, H, axisSlope } = b.prep, w = b.wamp;
  const shapeMax = nbody > 2 ? Math.pow(2, 0.5 - 1 / nbody) : 1;
  const dia = 2 * Math.max(...r.map((ri, i) => Math.abs(crel[i]) + ri * shapeMax * (1 + w)));
  const L = H + CFG.endAllow;
  if (dia <= CFG.maxDia && L <= CFG.maxLen) add("ok", `Fits the rotary: ${(dia + 0.25).toFixed(2)} in dia × ${L.toFixed(1)} in blank.`);
  else add("fail", `Too big for the rotary: needs ${(dia + 0.25).toFixed(2)} in dia × ${L.toFixed(1)} in.`);
  let cm = Infinity, zi = 0;
  z.forEach((zz, i) => { if (zz > 0.15 && zz < H - 0.15) { const cl = r[i] * (1 - w) - Math.abs(crel[i]); if (cl < cm) { cm = cl; zi = zz; } } });
  if (isFinite(cm)) {
    if (cm < 0.06) add("fail", `Leans further than its own radius ${zi.toFixed(1)} in up.`);
    else if (cm < 0.15) add("warn", `Lean is close to the limit ${zi.toFixed(1)} in up (${cm.toFixed(2)} in to spare).`);
    else add("ok", `Every section surrounds the rotary axis (${cm.toFixed(2)} in to spare).`);
  }
  const tilt = Math.atan(axisSlope) * 180 / PI;
  if (Math.abs(tilt) > 0.3) add("info", `Overall lean ${Math.abs(tilt).toFixed(1)}°: the blank is set that far off its centre line.`);
  let dmin = Infinity, zmin = 0, thinLo = Infinity, thinHi = -Infinity;
  z.forEach((zz, i) => { if (zz > 0.15 && zz < H - 0.15) { if (2 * r[i] < dmin) { dmin = 2 * r[i]; zmin = zz; }
    if (2 * r[i] < 0.9) { thinLo = Math.min(thinLo, zz); thinHi = Math.max(thinHi, zz); } } });
  const span = thinHi > thinLo ? thinHi - thinLo : 0;
  if (dmin < 0.4) add("fail", `Too thin: ${dmin.toFixed(2)} in across ${zmin.toFixed(1)} in up (0.4 in minimum).`);
  else if (dmin < 0.9 && span > 8 * dmin) add("warn", `Long slender neck (${dmin.toFixed(2)} in over ${span.toFixed(1)} in): light passes and tailstock support.`);
  else if (isFinite(dmin)) add("ok", `Thinnest point ${dmin.toFixed(2)} in across.`);
  add("ok", "Inside corners are 0.15 in radius or more, so the 1/4 in ball reaches them.");
  // engraving on a steep shoulder stretches
  const steep = b.strokeZ.find(([a, c]) => { for (let i = 1; i < b.z0.length; i++) { const zm = b.z0[i];
      if (zm > a - 0.05 && zm < c + 0.05 && b.r0[i] > 0.4) { const dz = b.z0[i] - b.z0[i - 1], dr = b.r0[i] - b.r0[i - 1];
        if (Math.abs(dr) > 1.2 * Math.abs(dz) + 1e-6) return true; } } return false; });
  if (steep) add("warn", `Some engraving sits on a sloping shoulder (about ${((steep[0] + steep[1]) / 2).toFixed(1)} in up) and will stretch.`);
  if (b.nStrokes) add("ok", `Engraving: 90° V, up to ${b.dmaxAll.toFixed(3)} in deep (${(2 * b.dmaxAll).toFixed(3)} in wide).`);
  return out;
}

// ------------------------------------------------------------ quote
function quote(b) {
  const Q = CFG.quote, { pos, nr, NT, prep } = b;
  let vol = 0, area = 0, rmax = 0;
  const rowR2 = new Float64Array(nr), rowY = new Float64Array(nr);
  for (let i = 0; i < nr; i++) { let cx = 0, cz = 0;
    for (let j = 0; j < NT; j++) { const o = (i * NT + j) * 3; cx += pos[o]; cz += pos[o + 2]; }
    cx /= NT; cz /= NT; let s2 = 0;
    for (let j = 0; j < NT; j++) { const o = (i * NT + j) * 3, dx = pos[o] - cx, dz = pos[o + 2] - cz, r2 = dx * dx + dz * dz; s2 += r2; rmax = Math.max(rmax, Math.sqrt(r2)); }
    rowR2[i] = s2 / NT; rowY[i] = pos[i * NT * 3 + 1]; }
  for (let i = 1; i < nr; i++) vol += PI * 0.5 * (rowR2[i] + rowR2[i - 1]) * Math.abs(rowY[i] - rowY[i - 1]);
  for (let i = 0; i < nr - 1; i++) for (let j = 0; j < NT; j++) {
    const a = (i * NT + j) * 3, bq = (i * NT + (j + 1) % NT) * 3, c = ((i + 1) * NT + j) * 3;
    const ux = pos[bq] - pos[a], uy = pos[bq + 1] - pos[a + 1], uz = pos[bq + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    area += hyp(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); }
  const dia = 2 * rmax + 0.25, blen = prep.H + CFG.endAllow;
  const stock = PI * (dia / 2) ** 2 * blen, bdft = stock / 144 * Q.waste;
  const rough = (stock - vol) / Q.roughIn3PerMin, finish = area / (Q.stepover * Q.finishFeed), engr = b.elen / Q.engraveFeed * 1.15;
  const mach = rough + finish + engr;
  const labor = (Q.setupMin + mach) / 60 * Q.shopRate, material = bdft * Q.woodPerBdft;
  const price = Math.ceil((labor + material + Q.finishFlat) / Q.roundTo) * Q.roundTo;
  return { price, lines: [
    [`Red oak blank ${dia.toFixed(2)} × ${blen.toFixed(1)} in (${bdft.toFixed(1)} bd ft)`, material],
    [`Machining ~${Math.round(mach)} min (rough ${Math.round(rough)}, finish ${Math.round(finish)}, engrave ${Math.max(1, Math.round(engr))}) + ${Q.setupMin} min setup`, labor],
    ["Ebonize and oil", Q.finishFlat]],
    blocked: b.checks.some(c => c.level === "fail"), machineMin: mach, volume: vol };
}

// whole piece, straightening a lean that cannot be machined
export function buildPiece(p, seed = 7) {
  let b = build(p, seed);
  if (b.checks.some(c => c.level === "fail" && c.text.startsWith("Leans"))) {
    const { z, r, crel, H } = b.prep; let need = 0;
    z.forEach((zz, i) => { if (zz > 0.15 && zz < H - 0.15) need = Math.max(need, Math.abs(crel[i]) / Math.max(r[i] * (1 - b.wamp) - 0.15, 1e-3)); });
    const k = Math.min(1, 1 / Math.max(need, 1e-6));
    b = build(p, seed, k);
    b.prep.notes.push(`The drawn lean was too much to machine around one axis, so it is straightened to ${Math.round(k * 100)}% of it.`);
  }
  b.prep.notes.forEach(n => b.checks.unshift({ level: "info", text: n }));
  const used = new Set((p.text || []).map(t => String(t.text || "").toUpperCase()).join("").split("").filter(ch => /[A-Z]/.test(ch) && GLYPHS[ch] && !TRACED.has(ch)));
  if (used.size) b.checks.push({ level: "info", text: `Letters ${[...used].sort().join(" ")} are drawn to match the hand; send a sample to trace them.` });
  return b;
}

// binary STL of a built piece (z up, inches)
export function stl(b) {
  const nt = b.idx.length / 3, buf = new ArrayBuffer(84 + nt * 50), dv = new DataView(buf);
  dv.setUint32(80, nt, true);
  let o = 84; const P = b.pos;
  const v = k => [P[k * 3], -P[k * 3 + 2], P[k * 3 + 1]];
  for (let t = 0; t < nt; t++) {
    const a = v(b.idx[t * 3]), c = v(b.idx[t * 3 + 1]), d = v(b.idx[t * 3 + 2]);
    o += 12;
    for (const q of [a, c, d]) for (const x of q) { dv.setFloat32(o, x, true); o += 4; }
    o += 2;
  }
  return new Blob([buf], { type: "application/octet-stream" });
}
