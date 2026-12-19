"""Wonky rotary pieces v2 - bottles, jars, cans and split bookends for a 4th axis.

Each piece is a radial height field about its own axis (r as a function of angle and profile
station), so a cutter coming in radially can reach every point (subject to tool radius).
Engraving is variable-depth 90 deg V: depth at a point = D(s) - distance to the stroke
centreline (a 90 deg V's flank drops 1:1), clamped at 0. D varies along each stroke.
Strokes live in the unwrapped (u = arc length from the front, z) plane, are rasterised at
0.005 in and sampled onto the mesh.

Handwriting: glyphs traced from the 2026-12-19 phone sketch (MOONSHINE / CATSUP). J L R Y Z
were not in the sketch and are drawn by Claude in the same loose style.

usage: python3 rotary.py <NAME|all> <out_dir>
writes <NAME>.3dm (mesh + V90 tip paths with depth user text) and <NAME> depth map.png
"""
import math, json, sys, os
import numpy as np

S = 0.0123          # inches per sketch pixel
DS = 0.018          # profile spacing (in)
RES = 0.005         # engraving raster (in)

# ================================================================= geometry helpers
def fillet_polyline(pts, radii, seg=12):
    P = [np.array(p, float) for p in pts]
    out = [P[0]]
    for i in range(1, len(P) - 1):
        A, B, C = P[i - 1], P[i], P[i + 1]
        rad = radii[i]
        u1 = (A - B) / np.linalg.norm(A - B); u2 = (C - B) / np.linalg.norm(C - B)
        ang = math.acos(max(-1, min(1, float(u1 @ u2))))
        if rad <= 0 or ang > math.pi - 1e-3:
            out.append(B); continue
        t = rad / math.tan(ang / 2)
        t = min(t, 0.45 * np.linalg.norm(A - B), 0.45 * np.linalg.norm(C - B))
        rad = t * math.tan(ang / 2)
        p1, p2 = B + u1 * t, B + u2 * t
        bis = (u1 + u2) / np.linalg.norm(u1 + u2)
        ctr = B + bis * (rad / math.sin(ang / 2))
        a1 = math.atan2((p1 - ctr)[1], (p1 - ctr)[0]); a2 = math.atan2((p2 - ctr)[1], (p2 - ctr)[0])
        da = (a2 - a1 + math.pi) % (2 * math.pi) - math.pi
        for k in range(seg + 1):
            a = a1 + da * k / seg
            out.append(ctr + rad * np.array([math.cos(a), math.sin(a)]))
    out.append(P[-1])
    return np.array(out)

def resample(poly, ds):
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(poly, axis=0), axis=1))]
    n = int(d[-1] / ds) + 1
    s = np.linspace(0, d[-1], n)
    return np.c_[np.interp(s, d, poly[:, 0]), np.interp(s, d, poly[:, 1])]

def shape_r(theta, n):
    c, s = np.abs(np.cos(theta)), np.abs(np.sin(theta))
    return (c ** n + s ** n) ** (-1.0 / n)

def unit_arc(n, m=4000):
    th = np.linspace(-math.pi / 2, 1.5 * math.pi, m + 1)
    r = shape_r(th, n)
    x, y = r * np.cos(th), r * np.sin(th)
    return th, np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]

def catmull(pts, step=0.012, closed=False):
    pts = np.asarray(pts, float)
    if len(pts) < 2:
        return pts
    if len(pts) == 2:
        return resample(pts, step) if np.linalg.norm(pts[1] - pts[0]) > 0 else pts
    P = np.vstack([pts[-1], pts, pts[0], pts[1]]) if closed else np.vstack([pts[0], pts, pts[-1]])
    nseg = len(pts) if closed else len(pts) - 1
    out = []
    for i in range(1, nseg + 1):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        n = max(2, int(np.linalg.norm(p2 - p1) / step))
        for k in range(n):
            t = k / n
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(P[nseg + 1] if not closed else P[1])
    return np.array(out)

def taper(n, dmin, dmax, rng, wob=0.15, power=0.7):
    t = np.linspace(0, 1, n)
    return (dmin + (dmax - dmin) * np.sin(np.pi * t) ** power) * (1 + wob * (rng.random(n) - 0.5))

# ================================================================= handwriting
def _norm(strokes, x0, ybase, h):
    return [[((x - x0) / h, (ybase - y) / h) for x, y in s] for s in strokes]

def _oval():
    a = np.linspace(0, 2 * math.pi * 1.07, 34) + 1.2
    return [[(0.46 + 0.46 * math.cos(t) * (1 + 0.05 * math.sin(3 * t)), 0.5 + 0.5 * math.sin(t)) for t in a]]

GLYPHS = {
    # traced (zoomed crop px), normalised to cap height 1
    "M": _norm([[(80,130),(92,98),(100,75),(122,100),(140,115),(165,88),(185,70),(196,105),(205,135)]], 80, 135, 65),
    "O": _oval(),
    "N": _norm([[(335,320),(340,292),(345,265),(365,288),(385,310),(398,290),(410,270),(432,250)]], 335, 320, 70),
    "S": _norm([[(75,236),(58,240),(45,252),(52,270),(78,288),(80,302),(70,312),(45,316)]], 45, 316, 80),
    "H": _norm([[(145,245),(142,278),(140,310)], [(141,279),(175,276),(206,272)], [(205,245),(207,275),(210,305)]], 140, 310, 65),
    "I": _norm([[(268,255),(269,288),(270,320)]], 262, 320, 65),
    "E": _norm([[(550,212),(520,220),(490,230),(484,270),(480,310),(512,306),(545,300)], [(490,266),(512,263),(535,260)]], 480, 310, 98),
    "C": _norm([[(105,70),(75,80),(58,115),(50,150),(70,165),(105,158)]], 50, 165, 95),
    "A": _norm([[(160,150),(178,112),(195,75),(218,110),(240,145)], [(165,125),(190,120),(215,115)]], 160, 150, 75),
    "T": _norm([[(275,80),(330,70),(380,60)], [(340,85),(342,120),(345,155)]], 275, 155, 95),
    "U": [[(0.0, 1.0), (0.02, 0.5), (0.10, 0.10), (0.36, 0.0), (0.62, 0.22), (0.72, 0.62), (0.76, 1.03)]],  # sketch U, arms evened
    "P": _norm([[(690,160),(690,100),(690,45),(745,40),(760,70),(740,100),(690,115)]], 690, 160, 120),
    # not in the sketch: Claude, in the same hand
    "J": [[(0.62, 1.0), (0.60, 0.55), (0.55, 0.15), (0.36, 0.0), (0.12, 0.04), (0.0, 0.22)]],
    "L": [[(0.06, 1.0), (0.03, 0.5), (0.04, 0.02), (0.35, 0.03), (0.62, 0.07)]],
    "R": [[(0.06, 0.0), (0.05, 0.5), (0.07, 1.0), (0.42, 1.0), (0.6, 0.84), (0.5, 0.6), (0.1, 0.52)],
          [(0.22, 0.53), (0.45, 0.26), (0.68, 0.0)]],
    "Y": [[(0.0, 1.0), (0.17, 0.74), (0.34, 0.48)], [(0.70, 1.02), (0.5, 0.72), (0.34, 0.48), (0.31, 0.22), (0.30, 0.0)]],
    "Z": [[(0.02, 0.96), (0.35, 0.99), (0.68, 1.03), (0.40, 0.52), (0.06, 0.02), (0.40, 0.04), (0.74, 0.08)]],
}

def text(s, uc, zb, H, rng, dmin=0.02, dmax=0.05, track=0.30, word=0.55):
    """hand-lettered single-stroke text centred on u=uc, baseline zb, cap height H."""
    items, x = [], 0.0
    for ch in s:
        if ch == " ":
            x += word; continue
        g = GLYPHS[ch]
        sc = 1 + rng.uniform(-0.07, 0.07)
        w = max(p[0] for st in g for p in st) * sc
        items.append((g, x, sc, rng.uniform(-0.05, 0.05), math.radians(rng.uniform(-5, 5))))
        x += w + track * (1 + rng.uniform(-0.25, 0.25))
    width = x - track
    out = []
    for g, x0, sc, dz, rot in items:
        c, sn = math.cos(rot), math.sin(rot)
        for st in g:
            p = np.array(st) * sc
            p = np.c_[p[:, 0] * c - p[:, 1] * sn, p[:, 0] * sn + p[:, 1] * c]
            p = p + rng.normal(0, 0.012, p.shape)
            p = np.c_[uc + (x0 - width / 2 + p[:, 0]) * H, zb + (dz + p[:, 1]) * H]
            q = catmull(p, 0.012)
            out.append((q, taper(len(q), dmin, dmax, rng)))
    return out

# ================================================================= patterns
BOTEH = [(0.0, -1.0), (0.72, -0.72), (1.0, 0.0), (0.92, 0.72), (0.62, 1.32), (0.12, 1.78), (-0.45, 1.95),
         (-1.0, 1.72), (-0.62, 1.52), (-0.44, 1.16), (-0.6, 0.68), (-0.92, 0.28), (-1.0, -0.1), (-0.72, -0.75)]

def paisley(uc, zc, a, rng, flip=False, rot=0.0, dmax=0.06, dots=True):
    """one boteh: variable-depth outline (fat belly, thin tip), inner echo, curl, dotted halo."""
    c, s = math.cos(rot), math.sin(rot)
    sx = -1 if flip else 1
    def T(p):
        p = np.asarray(p, float)
        x, y = p[:, 0] * sx, p[:, 1]
        return np.c_[uc + a * (x * c - y * s), zc + a * (x * s + y * c)]
    out = []
    base = np.array(BOTEH) + rng.normal(0, 0.03, (len(BOTEH), 2))
    o = catmull(base, 0.03, closed=True)
    belly = np.clip(1 - (o[:, 1] + 1) / 3.2, 0.15, 1)          # deeper low on the belly
    out.append((T(o), dmax * (0.35 + 0.65 * belly) * (1 + 0.1 * (rng.random(len(o)) - 0.5))))
    inner = o * 0.52 + np.array([0.12, -0.06])
    out.append((T(inner), 0.55 * dmax * (0.4 + 0.6 * belly)))
    th = np.linspace(0, 2.6 * math.pi, 70)
    rr = 0.36 * (1 - th / (3.0 * math.pi))
    curl = np.c_[0.02 + rr * np.cos(th + 1.0), -0.15 + rr * np.sin(th + 1.0)]
    out.append((T(curl), np.linspace(0.65 * dmax, 0.2 * dmax, len(curl))))
    if dots:   # dimples (a plunge of a 90 V makes a cone) around the outline
        ring = catmull(np.array(BOTEH) * 1.28 + [0, 0.02], 0.03, closed=True)
        dd = np.r_[0, np.cumsum(np.linalg.norm(np.diff(ring, axis=0), axis=1))]
        for k, t in enumerate(np.arange(0.2, dd[-1] - 0.2, 0.42)):
            p = np.array([[np.interp(t, dd, ring[:, 0]), np.interp(t, dd, ring[:, 1])]])
            D = dmax * (0.35 + 0.35 * (k % 2) + 0.15 * rng.random())
            out.append((T(np.vstack([p, p])), np.array([D, D])))
    return out

def wave_band(zc, Lrow, rng, amp=0.075, lam=1.05, dmin=0.022, dmax=0.072, ph=0.0):
    n = max(1, round(Lrow / lam)); lam = Lrow / n
    u = np.linspace(-Lrow / 2, Lrow / 2, int(Lrow / 0.012))
    jit = 0.012 * np.sin(2 * math.pi * u / Lrow * 3 + ph) + 0.006 * np.sin(2 * math.pi * u / Lrow * 7)
    z = zc + amp * np.sin(2 * math.pi * u / lam + ph) + 0.27 * amp * np.sin(4 * math.pi * u / lam + ph) + jit
    D = dmin + (dmax - dmin) * np.sin(math.pi * u / lam + ph) ** 4
    return [(np.c_[u, z], D)]

def zigzag_band(zc, Lrow, rng, amp=0.17, lam=0.62, dmin=0.02, dmax=0.07):
    """lightning zigzag: sharp corners, every other leg deep."""
    n = max(2, round(Lrow / lam)); lam = Lrow / n
    out = []
    for k in range(2 * n):
        u0 = -Lrow / 2 + k * lam / 2; u1 = u0 + lam / 2
        z0 = zc + amp * (1 if k % 2 else -1) + rng.normal(0, 0.012)
        z1 = zc + amp * (-1 if k % 2 else 1) + rng.normal(0, 0.012)
        p = resample(np.array([[u0, z0], [u1, z1]]), 0.012)
        deep = dmax if k % 4 in (0, 1) else dmin + 0.5 * (dmax - dmin)
        out.append((p, taper(len(p), dmin, deep, rng, wob=0.05, power=0.5)))
    return out

def dot_band(zc, Lrow, rng, pitch=0.30, dmin=0.012, dmax=0.05, rows=2, dz=0.2):
    out = []
    n = round(Lrow / pitch); pitch = Lrow / n
    for r in range(rows):
        for k in range(n):
            u = -Lrow / 2 + (k + 0.5 * r) * pitch
            z = zc + (r - (rows - 1) / 2) * dz + rng.normal(0, 0.01)
            D = dmin + (dmax - dmin) * (0.5 + 0.5 * math.sin(2 * math.pi * k / n * 3 + r))
            p = np.array([[u, z], [u, z]])
            out.append((p, np.array([D, D])))
    return out

def helix(z0, z1, turns, Lrow, dmin, dmax):
    n = int(turns * Lrow / 0.012)
    t = np.linspace(0, 1, n)
    u = t * turns * Lrow - Lrow / 2
    z = z0 + (z1 - z0) * t
    D = dmin + (dmax - dmin) * (0.5 + 0.5 * np.sin(2 * math.pi * t * turns * 2))
    D *= np.clip(t * 12, 0, 1) * np.clip((1 - t) * 12, 0, 1)      # run in / run out
    return [(np.c_[u, z], D)]

def drips(ztop, Lrow, rng, n=11, dmin=0.015, dmax=0.05):
    out = []
    pitch = Lrow / n
    tops = []
    for k in range(n):
        u = -Lrow / 2 + (k + 0.5) * pitch + rng.normal(0, 0.06)
        L = rng.uniform(0.35, 1.35)
        zt = ztop + rng.normal(0, 0.03)
        tops.append((u, zt))
        p = np.array([[u, zt], [u + rng.normal(0, 0.02), zt - L * 0.5], [u + rng.normal(0, 0.02), zt - L]])
        q = catmull(p, 0.012)
        out.append((q, np.linspace(dmin, dmax * 0.8, len(q))))
        b = q[-1]                                                   # the drop at the end
        out.append((np.vstack([b, b + [0, -0.02]]), np.array([dmax * 1.4, dmax * 1.4])))
    # the spill line along the top, scalloped between drips
    u = np.linspace(-Lrow / 2, Lrow / 2, int(Lrow / 0.012))
    z = ztop + 0.06 * np.cos(2 * math.pi * (u + Lrow / 2) / pitch - math.pi) + 0.012 * np.sin(2 * math.pi * u / Lrow * 3)
    out.append((np.c_[u, z], 0.03 + 0.01 * np.sin(2 * math.pi * u / pitch)))
    return out

# ================================================================= builder
def build(spec, seed):
    rng = np.random.default_rng(seed)
    prof = resample(fillet_polyline(spec["pts"], spec["fil"]), DS)
    r0, z0 = prof[:, 0], prof[:, 1]
    nbody = spec.get("nbody", 2.0)
    tha, da = unit_arc(nbody)
    Lunit = da[-1]
    zlo, zhi = spec["engr_z"]; rmin = spec.get("engr_rmin", 0.4)
    band_rows = np.where((r0 > rmin) & (z0 > zlo) & (z0 < zhi))[0]
    zb, rb = z0[band_rows], r0[band_rows]
    order = np.argsort(zb)
    r_at = lambda z: np.interp(z, zb[order], rb[order])
    strokes = spec["strokes"](Lunit=Lunit, r_at=r_at, rng=rng)
    # wrap copies for strokes near the back seam
    allst = []
    for pts, D in strokes:
        Lr = Lunit * float(r_at(pts[:, 1].mean()))
        allst.append((pts, D))
        if np.abs(pts[:, 0]).max() > Lr / 2 - 0.5:
            allst.append((pts + [Lr, 0], D)); allst.append((pts - [Lr, 0], D))
    # raster the depth field in (u, z)
    Lmax = Lunit * rb.max()
    u_lo, z_lo = -Lmax / 2 - 0.4, zlo - 0.2
    nu, nz = int((Lmax + 0.8) / RES) + 1, int((zhi - zlo + 0.4) / RES) + 1
    ras = np.zeros((nz, nu), np.float32)
    for pts, D in allst:
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            Dm = max(D[i], D[i + 1])
            if Dm <= 0:
                continue
            i0 = max(0, int((min(a[0], b[0]) - Dm - u_lo) / RES)); i1 = min(nu, int((max(a[0], b[0]) + Dm - u_lo) / RES) + 2)
            j0 = max(0, int((min(a[1], b[1]) - Dm - z_lo) / RES)); j1 = min(nz, int((max(a[1], b[1]) + Dm - z_lo) / RES) + 2)
            if i0 >= i1 or j0 >= j1:
                continue
            pu = (u_lo + np.arange(i0, i1) * RES)[None, :]
            pz = (z_lo + np.arange(j0, j1) * RES)[:, None]
            ab = b - a; L2 = float(ab @ ab) or 1e-12
            t = np.clip(((pu - a[0]) * ab[0] + (pz - a[1]) * ab[1]) / L2, 0, 1)
            dist = np.hypot(pu - (a[0] + t * ab[0]), pz - (a[1] + t * ab[1]))
            d = (D[i] + t * (D[i + 1] - D[i])) - dist
            ras[j0:j1, i0:i1] = np.maximum(ras[j0:j1, i0:i1], d)
    ras = np.maximum(ras, 0)

    def surface(th):
        if th.ndim == 2:                       # per-row angles (split halves)
            TH = th; R0 = np.repeat(r0[:, None], th.shape[1], 1); Z0 = np.repeat(z0[:, None], th.shape[1], 1)
        else:
            TH, R0 = np.meshgrid(th, r0)
            Z0 = np.meshgrid(th, z0)[1]
        n = spec["nfun"](R0, Z0) if "nfun" in spec else np.full_like(R0, nbody)
        R = R0 * shape_r(TH, n) * (1 + spec["wobble"](TH, Z0, R0))
        tw = np.mod(th + math.pi / 2, 2 * math.pi) - math.pi / 2
        uu = np.interp(tw, tha, da)
        uu = np.where(uu > Lunit / 2, uu - Lunit, uu)
        U = R0 * (uu if uu.ndim == 2 else uu[None, :])
        fu = (U - u_lo) / RES; fz = (Z0 - z_lo) / RES
        inside = (fu >= 0) & (fu < nu - 1) & (fz >= 0) & (fz < nz - 1)
        iu = np.clip(fu.astype(int), 0, nu - 2); iz = np.clip(fz.astype(int), 0, nz - 2)
        wu = fu - iu; wz = fz - iz
        dep = ((1 - wz) * ((1 - wu) * ras[iz, iu] + wu * ras[iz, iu + 1])
               + wz * ((1 - wu) * ras[iz + 1, iu] + wu * ras[iz + 1, iu + 1]))
        bandm = (R0 > rmin) & (Z0 > zlo) & (Z0 < zhi)
        dep = np.where(inside & bandm, dep, 0)
        R = R - dep
        if "raise" in spec:
            R = R + spec["raise"](TH, Z0, R0)
        cx = spec["center"](Z0)
        X = cx + R * np.cos(TH); Y = R * np.sin(TH)
        Z = Z0 + spec.get("ztweak", lambda t, z: 0 * z)(TH, Z0) * np.clip(R0 / 0.15, 0, 1)
        if "ztilt" in spec:                    # plane tilt of the top: zero on the axis, no dip
            s_, ph_, zs_ = spec["ztilt"]
            Z = Z + s_ * R0 * np.cos(TH - ph_) * np.clip((Z0 - zs_) / 0.6, 0, 1)
        return X, Y, Z, dep

    NT = spec.get("nt", 900)
    meshes = []
    if spec.get("split"):
        k = spec["split"] / 2
        # each row starts and ends where the surface meets the kerf face (no folded slivers)
        dl = np.arcsin(np.clip(k / np.maximum(r0 * 0.985, 1e-9), 0, 1))[:, None]
        f = np.linspace(0, 1, NT // 2 + 1)[None, :]
        for lo, sgn in ((-math.pi, -1), (0.0, 1)):
            th = (lo + dl) + (math.pi - 2 * dl) * f
            X, Y, Z, dep = surface(th)
            Y = np.minimum(Y, -k) if sgn < 0 else np.maximum(Y, k)
            meshes.append(dict(X=X, Y=Y, Z=Z, wrap=False, cap=True, tag="A" if sgn < 0 else "B"))
    else:
        th = np.linspace(-math.pi / 2, 1.5 * math.pi, NT, endpoint=False)
        X, Y, Z, dep = surface(th)
        meshes.append(dict(X=X, Y=Y, Z=Z, wrap=True, cap=False, tag=""))
    # tool tip paths: stroke centrelines at depth D (originals only)
    paths = []
    for pts, D in strokes:
        zz = pts[:, 1]; rr = r_at(zz)
        Lr = Lunit
        thp = np.interp(np.mod(pts[:, 0] / rr, Lr), da, tha)
        rs = rr * shape_r(thp, nbody) * (1 + spec["wobble"](thp, zz, rr)) - D
        paths.append(np.c_[spec["center"](zz) + rs * np.cos(thp), rs * np.sin(thp), zz, D])
    allX = np.concatenate([m["X"].ravel() for m in meshes]); allY = np.concatenate([m["Y"].ravel() for m in meshes])
    allZ = np.concatenate([m["Z"].ravel() for m in meshes])
    stats = dict(rows=len(prof), verts=int(sum(m["X"].size for m in meshes)), strokes=len(strokes),
                 max_depth=round(float(ras.max()), 4), max_groove_width=round(2 * float(ras.max()), 4),
                 height=round(float(allZ.max() - allZ.min()), 3),
                 max_dia_about_world_z=round(float(2 * np.hypot(allX, allY).max()), 3))
    return meshes, paths, stats, (ras, u_lo, z_lo)

def write_3dm(path, name, meshes, paths):
    import rhino3dm as r3
    f = r3.File3dm(); f.Settings.ModelUnitSystem = r3.UnitSystem.Inches
    for nm in (name, name + " V90 TIP PATHS"):
        L = r3.Layer(); L.Name = nm; f.Layers.Add(L)
    for m in meshes:
        X, Y, Z = m["X"], m["Y"], m["Z"]
        nr, nt = X.shape
        me = r3.Mesh()
        for i in range(nr):
            for j in range(nt):
                me.Vertices.Add(float(X[i, j]), float(Y[i, j]), float(Z[i, j]))
        cols = nt if m["wrap"] else nt - 1
        for i in range(nr - 1):
            for j in range(cols):
                a = i * nt + j; b = i * nt + (j + 1) % nt
                me.Faces.AddFace(a, b, b + nt, a + nt)
            if m["cap"]:                      # flat sawn face between the two edge columns
                a = i * nt + nt - 1; b = i * nt
                me.Faces.AddFace(a, b, b + nt, a + nt)
        at = r3.ObjectAttributes(); at.LayerIndex = 0; at.Name = (name + " " + m["tag"]).strip()
        f.Objects.AddMesh(me, at)
    for p in paths:
        pl = r3.Polyline([r3.Point3d(float(a), float(b), float(c)) for a, b, c, _ in p])
        at = r3.ObjectAttributes(); at.LayerIndex = 1
        at.SetUserString("tool", "90 deg V")
        at.SetUserString("depth_min", "%.4f" % p[:, 3].min()); at.SetUserString("depth_max", "%.4f" % p[:, 3].max())
        f.Objects.AddCurve(pl.ToPolylineCurve(), at)
    f.Write(path, 7)

def depth_png(path, ras):
    import cv2
    a = ras[::-1]
    img = (255 - np.clip(a / max(a.max(), 1e-6), 0, 1) * 255).astype(np.uint8)
    h, w = img.shape
    sc = min(1.0, 2400 / w)
    cv2.imwrite(path, cv2.resize(img, (int(w * sc), int(h * sc)), interpolation=cv2.INTER_AREA))

# ================================================================= pieces
def sk(ybot, cx0, cxs, ox, oy, zoom=2.0):
    def T(pts):
        out = []
        for x, y in pts:
            X = ox + x / zoom; Yp = oy + y / zoom
            z = (ybot - Yp) * S
            out.append(((X - (cx0 + cxs * z)) * S, z))
        return np.array(out)
    return T

def moon_strokes(Lunit, r_at, rng):
    T = sk(1347.0, 440.0, 20.0 / 5.1, 270, 1040)
    letters = [
        [(80,130),(92,98),(100,75),(122,100),(140,115),(165,88),(185,70),(196,105),(205,135)],
        "O1", "O2",
        [(465,130),(470,112),(476,96),(500,112),(530,128),(552,105),(565,85),(575,58)],
        [(75,236),(58,240),(45,252),(52,270),(78,288),(80,302),(70,312),(45,316)],
        [(145,245),(142,278),(140,310)], [(141,279),(175,276),(206,272)], [(205,245),(207,275),(210,305)],
        [(268,255),(269,288),(270,320)],
        [(335,320),(340,292),(345,265),(365,288),(385,310),(398,290),(410,270),(432,250)],
        [(550,212),(520,220),(490,230),(484,270),(480,310),(512,306),(545,300)], [(490,266),(512,263),(535,260)],
    ]
    out = []
    for L in letters:
        if isinstance(L, str):
            cx, cy = (277, 110) if L == "O1" else (348, 108)
            a = np.linspace(0, 2 * math.pi * 1.06, 40) + 1.2
            L = [(cx + 25 * math.cos(t) * (1 + 0.05 * math.sin(3 * t)), cy + 27 * math.sin(t)) for t in a]
        p = catmull(T(L), 0.015)
        out.append((p, taper(len(p), 0.018, 0.045, rng)))
    for zc, ph in ((4.02, 0.3), (0.62, 1.9)):
        out += wave_band(zc, Lunit * float(r_at(zc)), rng, ph=ph)
    back = Lunit * float(r_at(2.35)) / 2
    for k, du in enumerate((-0.62, 0.0, 0.62)):
        c = np.array([back + du, 2.35 + 0.03 * (k - 1) ** 2])
        for s in (1, -1):
            pts = np.array([c + [-0.24 * s, -0.36], c + [0.01 * k, 0.005], c + [0.24 * s, 0.36]]) + rng.normal(0, 0.012, (3, 2))
            p = catmull(pts, 0.015)
            out.append((p, taper(len(p), 0.025, 0.07, rng)))
    return out

def cat_strokes(Lunit, r_at, rng):
    T = sk(1362.0, 1077.0, -8.0 / 4.76, 850, 1100)
    letters = [
        [(105,70),(75,80),(58,115),(50,150),(70,165),(105,158)],
        [(160,150),(178,112),(195,75),(218,110),(240,145)], [(165,125),(190,120),(215,115)],
        [(275,80),(330,70),(380,60)], [(340,85),(342,120),(345,155)],
        [(460,60),(430,75),(440,100),(475,120),(470,145),(445,150)],
        [(530,95),(540,140),(575,150),(605,120),(610,55)],
        [(690,160),(690,100),(690,45),(745,40),(760,70),(740,100),(690,115)],
    ]
    out = []
    for L in letters:
        p = catmull(T(L), 0.015)
        out.append((p, taper(len(p), 0.02, 0.05, rng)))
    return out

def cat_band(T, Z, R0):
    x = R0 * np.cos(T)
    d = np.abs(Z - (5.75 + 0.12 * x))
    prof = np.where(d < 0.07, 1.0, np.where(d < 0.12, 0.5 + 0.5 * np.cos(np.pi * (d - 0.07) / 0.05), 0.0))
    return 0.04 * prof * ((Z > 5.2) & (Z < 6.4) & (R0 < 2.0))

def jump_strokes(Lunit, r_at, rng):
    out = text("JUMP", 0.0, 4.05, 0.95, rng, 0.022, 0.058)
    out += text("JUICE", 0.05, 2.75, 0.95, rng, 0.022, 0.058)
    for zc in (6.05, 1.25):
        out += zigzag_band(zc, Lunit * float(r_at(zc)), rng)
    return out

def jump_dent(T, Z, R0):
    """a knock on the back shoulder, like a dropped can."""
    dth = (T - 2.2 + math.pi) % (2 * math.pi) - math.pi
    return -0.13 * np.exp(-(dth ** 2) / 0.09 - ((Z - 5.2) ** 2) / 0.35) * (R0 > 1.5)

def slurry_strokes(Lunit, r_at, rng):
    out = text("SLURRY", 0.0, 1.05, 0.95, rng, 0.022, 0.058, track=0.26)
    out += drips(4.25, Lunit * float(r_at(4.25)), rng)
    out += helix(5.62, 6.18, 2.3, Lunit * float(r_at(5.9)), 0.022, 0.045)
    return out

def slurry_sag(T, Z, R0):
    dth = (T + 0.25 + math.pi) % (2 * math.pi) - math.pi
    return 0.14 * np.exp(-(dth ** 2) / 0.7 - ((Z - 1.5) ** 2) / 0.9) * (R0 > 1.5)

def tomato_strokes(Lunit, r_at, rng):
    out = text("TOMATO", 0.0, 3.55, 0.62, rng, 0.018, 0.045, track=0.26)
    out += text("SIZZLE", 0.04, 2.62, 0.62, rng, 0.018, 0.045, track=0.26)
    Lr = Lunit * float(r_at(5.0)); n = round(Lr / 0.95)
    for k in range(n):
        out += paisley(-Lr / 2 + (k + 0.5) * Lr / n, 5.0 + 0.05 * (k % 2), 0.21, rng,
                       flip=bool(k % 2), rot=0.25 if k % 2 else -0.25, dmax=0.042, dots=False)
    out += dot_band(1.35, Lunit * float(r_at(1.35)), rng, pitch=0.26, rows=2, dz=0.19)
    return out

def bookend_strokes(Lunit, r_at, rng):
    out = []
    zrows = [0.95, 2.6, 4.25, 5.85]
    for ri, zc in enumerate(zrows):
        Lr = Lunit * float(r_at(zc)); n = 12; pitch = Lr / n
        for k in range(n):
            u = -Lr / 2 + (k + 0.5 * (ri % 2)) * pitch + rng.normal(0, 0.05)
            out += paisley(u, zc + rng.normal(0, 0.05), 0.40, rng, flip=bool((k + ri) % 2),
                           rot=(0.35 if (k + ri) % 2 else -0.35) + rng.normal(0, 0.08), dmax=0.065)
    return out

PIECES = {
    "MOONSHINE": dict(
        pts=[(0, 0), (2.46, 0), (2.50, 2.5), (2.40, 5.10), (0.36, 5.30), (0.33, 9.55), (0.47, 9.62), (0.48, 10.12), (0, 10.18)],
        fil=[0, 0.25, 3.0, 0.35, 0.13, 0.05, 0.06, 0.07, 0], nbody=3.0,
        nfun=lambda R0, Z0: 2.0 + 1.0 * np.clip((R0 - 0.8) / 1.2, 0, 1),
        wobble=lambda T, Z, R: 0.010 * np.sin(2 * T + 1.3 + 0.4 * Z) + 0.007 * np.sin(3 * T + 0.7 - 0.3 * Z) + 0.004 * np.sin(T + 2.0 + 0.9 * Z),
        center=lambda Z: np.where(Z < 5.1, 0.25 * Z / 5.1, 0.25 + 0.13 * (Z - 5.1) / 5.08),
        ztweak=lambda T, Z: np.where(Z > 9.6, 0.03 * np.cos(T - 0.4) * np.clip((Z - 9.6) / 0.3, 0, 1), 0),
        engr_z=(0.2, 5.0), engr_rmin=2.0, strokes=moon_strokes, seed=7, x=0.0),
    "CATSUP": dict(
        pts=[(0, 0), (2.80, 0), (2.66, 4.76), (1.97, 5.05), (0.98, 9.66), (1.06, 9.70), (1.06, 9.84), (1.00, 9.88), (1.02, 10.42), (0, 10.48)],
        fil=[0, 0.45, 0.25, 0.2, 0.05, 0.03, 0.03, 0.03, 0.06, 0],
        wobble=lambda T, Z, R: 0.012 * np.sin(2 * T + 0.2 - 0.35 * Z) + 0.006 * np.sin(3 * T + 2.1 + 0.5 * Z) + 0.005 * np.sin(T + 1.0 + 0.6 * Z),
        center=lambda Z: np.where(Z < 4.76, -0.10 * Z / 4.76, np.where(Z < 5.0, -0.10 - 0.05 * (Z - 4.76) / 0.24,
                                  np.where(Z < 9.68, -0.15 + 0.31 * (Z - 5.0) / 4.68, 0.16))),
        ztweak=lambda T, Z: np.where(Z > 9.9, 0.025 * np.cos(T + 2.2) * np.clip((Z - 9.9) / 0.3, 0, 1), 0),
        engr_z=(0.2, 4.7), engr_rmin=2.2, strokes=cat_strokes, seed=8, x=7.5, **{"raise": cat_band}),
    "JUMP JUICE": dict(
        pts=[(0, 0), (1.80, 0), (2.10, 0.35), (2.12, 6.9), (1.92, 7.28), (1.97, 7.42), (0, 7.46)],
        fil=[0, 0.15, 0.2, 0.25, 0.06, 0.05, 0],
        wobble=lambda T, Z, R: 0.009 * np.sin(2 * T + 2.4 + 0.5 * Z) + 0.006 * np.sin(3 * T - 0.4 * Z) + 0.004 * np.sin(5 * T + 1.1),
        center=lambda Z: 0.03 * np.sin(Z * 0.6) + 0.025 * Z,
        ztweak=lambda T, Z: np.where(Z > 7.0, 0.05 * np.cos(T - 2.6) * np.clip((Z - 7.0) / 0.3, 0, 1), 0),
        engr_z=(0.4, 6.6), engr_rmin=1.9, strokes=jump_strokes, seed=9, x=13.4, **{"raise": jump_dent}),
    "SLURRY": dict(
        pts=[(0, 0), (2.20, 0), (2.75, 1.8), (2.60, 4.6), (1.90, 5.4), (1.95, 6.4), (1.70, 6.5), (0, 6.46)],
        fil=[0, 0.3, 1.2, 0.8, 0.3, 0.06, 0.05, 0],
        wobble=lambda T, Z, R: 0.014 * np.sin(2 * T + 0.9 - 0.3 * Z) + 0.008 * np.sin(3 * T + 1.7 + 0.6 * Z) + 0.006 * np.sin(T - 0.5 + 0.7 * Z),
        center=lambda Z: -0.12 * np.sin(Z * 0.45) + 0.02 * Z,
        engr_z=(0.4, 6.35), engr_rmin=1.6, strokes=slurry_strokes, seed=10, x=19.6, **{"raise": slurry_sag}),
    "TOMATO SIZZLE": dict(
        pts=[(0, 0), (1.55, 0), (1.68, 3.0), (1.60, 6.2), (0.55, 8.1), (0.50, 10.2), (0.63, 10.32), (0.63, 10.85), (0, 10.9)],
        fil=[0, 0.25, 2.0, 0.7, 0.5, 0.1, 0.04, 0.08, 0],
        wobble=lambda T, Z, R: 0.012 * np.sin(2 * T + 2.9 + 0.45 * Z) + 0.007 * np.sin(3 * T + 0.3 - 0.4 * Z) + 0.006 * np.sin(T + 0.8 * Z),
        center=lambda Z: np.where(Z < 6.2, 0.04 * Z, 0.248 - 0.11 * (Z - 6.2)) + 0.05 * np.sin(Z * 0.9),
        ztweak=lambda T, Z: np.where(Z > 10.4, 0.03 * np.cos(T + 1.0) * np.clip((Z - 10.4) / 0.3, 0, 1), 0),
        engr_z=(0.4, 5.9), engr_rmin=1.2, strokes=tomato_strokes, seed=11, x=24.9),
    "BOOKENDS": dict(
        pts=[(0, 0), (2.95, 0), (3.10, 3.3), (2.88, 6.9), (0, 7.15)],
        fil=[0, 0.2, 3.0, 0.45, 0], nt=1500, split=0.0625,
        wobble=lambda T, Z, R: 0.018 * np.sin(2 * T + 0.6 + 0.35 * Z) + 0.010 * np.sin(3 * T + 2.2 - 0.5 * Z) + 0.006 * np.sin(5 * T + 0.3 * Z),
        center=lambda Z: 0.06 * np.sin(Z * 0.5),
        ztilt=(0.028, 0.3, 6.5),
        engr_z=(0.2, 6.8), engr_rmin=2.0, strokes=bookend_strokes, seed=12, x=33.0),
}

if __name__ == "__main__":
    which, outdir = sys.argv[1], sys.argv[2]
    names = list(PIECES) if which == "all" else [which]
    res = {}
    for nm in names:
        spec = PIECES[nm]
        meshes, paths, st, (ras, _, _) = build(spec, spec["seed"])
        for m in meshes:
            m["X"] = m["X"] + spec["x"]
        for p in paths:
            p[:, 0] += spec["x"]
        write_3dm(os.path.join(outdir, nm + ".3dm"), nm, meshes, paths)
        depth_png(os.path.join(outdir, nm + " depth map.png"), ras)
        res[nm] = st
        print(nm, json.dumps(st), flush=True)
