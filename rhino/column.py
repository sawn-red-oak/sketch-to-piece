"""Wonky Brancusi spiral column v1 (sketch 2026-12-19 #2).

The valleys are made by the tool, not drawn: a 90 deg V bit (radial on the 4th axis, assumed
1/2 in cutting dia, so it cuts to .25 from its tip) runs along a wonky helix whose lead, depth
and lean wander. The valley surface is the exact envelope of that bit's cone swept along the
path (minimum over tool positions), so the V finishes it in one pass: 90 deg included,
measured perpendicular to the path.

Above the V zone each flank turns shallower than 45 deg (a convex crease, so nothing the V
would have to cut is left), and the flanks of neighbouring valleys meet at peaks of whatever
angle the wonk gives them (the lollipop and the 1/4 ball finish those).

usage: python3 column.py <out.3dm>
"""
import math, sys, json
import numpy as np

H0 = 14.4                 # nominal height
RB = 0.25                 # V bit cutting radius (1/2 dia 90 deg V)
NT = 1000                 # columns around
S = 150                   # rows per helical band
N_TURNS = 6.0
Z_START = 2.45

def lead(phi):            # wandering lead (in per turn)
    return 1.55 + 0.16 * np.sin(0.7 * phi + 0.4) + 0.06 * np.sin(2.3 * phi + 1.1)

_pg = np.linspace(-6 * math.pi, 2 * math.pi * (N_TURNS + 6), 200001)
_zg = np.r_[0, np.cumsum(lead(0.5 * (_pg[1:] + _pg[:-1])) / (2 * math.pi) * np.diff(_pg))]
_zg = _zg - np.interp(0.0, _pg, _zg) + Z_START
def Zh(phi):              # valley height along the unwrapped helix
    return np.interp(phi, _pg, _zg)

PHI_END = 2 * math.pi * N_TURNS

def lean(theta, z):
    return 0.12 * np.clip(z / H0, 0, 1) ** 1.3 * np.cos(theta - 0.8)

def r_cyl(theta, z):
    return 3.06 + 0.03 * np.sin(2 * theta + 0.3 * z) + 0.02 * np.sin(3 * theta - 0.5 * z + 1) + lean(theta, z)

def r_valley(phi):
    """valley tip radius: wanders, runs out into the air at both ends of the helix."""
    th = np.mod(phi, 2 * math.pi)
    z = Zh(phi)
    base = 2.36 + 0.07 * np.sin(0.9 * phi + 1.0) + 0.035 * np.sin(2.7 * phi) + lean(th, z)
    ramp = np.clip(np.minimum(phi / 1.3, (PHI_END - phi) / 1.3), 0, 1)
    ramp = ramp * ramp * (3 - 2 * ramp)
    return base * ramp + (r_cyl(th, z) + 0.6) * (1 - ramp)

def s_up(phi): return 0.80 + 0.08 * np.sin(1.3 * phi + 0.2) + 0.04 * np.sin(3.1 * phi)       # flank slope dr/dz (<1)
def s_dn(phi): return 0.80 + 0.08 * np.sin(1.1 * phi + 2.1) + 0.04 * np.sin(2.9 * phi + 0.5)
def dstar(phi): return 0.18 + 0.035 * np.sin(1.7 * phi + 0.6)                                # V zone height (radial)

def z_top(theta):
    return H0 + 0.10 * np.cos(theta - 2.4)

# --------------------------------------------------------------------------- surface
def design(theta, z, kk):
    """outer surface before the V: cylinder, and tents rising from every valley (flanks < 45 deg)."""
    r = r_cyl(theta, z)
    for k in kk:
        phi = theta + 2 * math.pi * k
        dz = z - Zh(phi)
        rv = r_valley(phi); d = dstar(phi)
        s = np.where(dz > 0, s_up(phi), s_dn(phi))
        r = np.minimum(r, rv + d * (1 - s) + s * np.abs(dz))
    return r

DEL = np.linspace(-0.13, 0.13, 105)        # tool positions either side of the ray (rad)

def vcut(theta, z, r_in, k):
    """exact envelope of the radial 90 deg V cone (+ shank) swept along valley k."""
    out = r_in.copy()
    for a in range(0, len(theta), 40000):
        th = theta[a:a + 40000, None]; zz = z[a:a + 40000, None]
        phi = th + 2 * math.pi * k + DEL[None, :]
        zt = Zh(phi); rv = r_valley(phi)
        dz = zz - zt
        c, s = np.cos(DEL)[None, :], np.sin(DEL)[None, :]
        A = c * c - s * s
        disc = np.maximum(c * c * rv * rv - A * (rv * rv - dz * dz), 0)
        rc = (c * rv + np.sqrt(disc)) / A                      # where the ray enters the cone
        rho = np.sqrt((rc * s) ** 2 + dz ** 2)
        ok = (np.abs(dz) < RB) & (rho <= RB + 1e-9)            # inside the cutting cone, not past the bit
        rc = np.where(ok, rc, np.inf)
        out[a:a + 40000] = np.minimum(out[a:a + 40000], rc.min(axis=1))
    return out

def build():
    th = 2 * math.pi * np.arange(NT) / NT
    kmin, kmax = -3, int(N_TURNS) + 5
    t = np.arange(S) / S
    rows_k = np.repeat(np.arange(kmin, kmax), S); rows_t = np.tile(t, kmax - kmin)
    rows_k = np.r_[rows_k, kmax]; rows_t = np.r_[rows_t, 0.0]
    R = len(rows_k)
    TH = np.broadcast_to(th[None, :], (R, NT))
    P0 = TH + 2 * math.pi * rows_k[:, None]
    Zlo = Zh(P0); Zhi = Zh(P0 + 2 * math.pi)
    Z = Zlo + rows_t[:, None] * (Zhi - Zlo)
    Z = np.clip(Z, 0.0, z_top(TH))
    Zf, Tf = Z.ravel(), np.ascontiguousarray(TH).ravel()
    kk = range(kmin, kmax + 1)
    Rd = design(Tf, Zf, kk)
    Rv = Rd.copy()
    # V cut: only near a valley, against the nearest valley turn
    kf = np.broadcast_to(rows_k[:, None], (R, NT)).ravel(); tf = np.broadcast_to(rows_t[:, None], (R, NT)).ravel()
    for kofs in (0, 1):
        k_near = kf + kofs
        dzn = Zf - Zh(Tf + 2 * math.pi * k_near)
        m = np.abs(dzn) < RB + 0.02
        for k in np.unique(k_near[m]):
            mm = m & (k_near == k)
            Rv[mm] = vcut(Tf[mm], Zf[mm], Rv[mm], int(k))
    return th, Z, Rd.reshape(R, NT), Rv.reshape(R, NT), rows_k, rows_t

def checks(th, Z, Rv):
    """included angle at the valley, measured both ways, at sample points along the path."""
    res = []
    for phi in np.linspace(1.6, PHI_END - 1.6, 9):
        thv = math.fmod(phi, 2 * math.pi); zv = float(Zh(phi)); rv = float(r_valley(phi))
        dzs = np.array([-0.12, -0.06, 0.06, 0.12])
        r = vcut(np.full(4, thv), zv + dzs, np.full(4, 9.0), int(math.floor(phi / (2 * math.pi) + 1e-9)))
        sl = abs(r[1] - r[0]) / 0.06, abs(r[3] - r[2]) / 0.06          # axial-section flank slopes
        ax = math.degrees(math.atan(1 / sl[0]) + math.atan(1 / sl[1]))
        ld = float(lead(phi)); psi = math.atan(ld / (2 * math.pi * rv))
        res.append(dict(phi=round(phi, 2), z=round(zv, 3), r_tip=round(rv, 3),
                        axial_section_deg=round(ax, 2), helix_deg=round(math.degrees(psi), 2)))
    return res

if __name__ == "__main__":
    import time
    t0 = time.time()
    th, Z, Rd, Rv, rows_k, rows_t = build()
    t1 = time.time()
    R, nt = Z.shape
    X = Rv * np.cos(th)[None, :]; Y = Rv * np.sin(th)[None, :]
    cut = (Rd - Rv)
    st = dict(rows=R, verts=R * nt, build_s=round(t1 - t0, 1), height=round(float(Z.max()), 3),
              max_dia=round(float(2 * Rv.max()), 3), min_valley_r=round(float(Rv.min()), 3),
              max_v_cut=round(float(cut.max()), 4), checks=checks(th, Z, Rv))
    print(json.dumps(st, indent=1))
    if len(sys.argv) > 1:
        import rhino3dm as r3
        f = r3.File3dm(); f.Settings.ModelUnitSystem = r3.UnitSystem.Inches
        for nm in ("SPIRAL COLUMN", "SPIRAL COLUMN V90 TIP PATH"):
            L = r3.Layer(); L.Name = nm; f.Layers.Add(L)
        me = r3.Mesh()
        for i in range(R):
            for j in range(nt):
                me.Vertices.Add(float(X[i, j]), float(Y[i, j]), float(Z[i, j]))
        for i in range(R - 1):
            for j in range(nt - 1):
                a = i * nt + j
                me.Faces.AddFace(a, a + 1, a + 1 + nt, a + nt)
            if i + S + 1 < R:                     # seam: last column meets the next band up at theta 0
                a = i * nt + nt - 1; b = (i + S) * nt
                me.Faces.AddFace(a, b, b + nt, a + nt)
        pb = me.Vertices.Add(0.0, 0.0, 0.0)
        for j in range(nt):                       # bottom cap from row 0
            me.Faces.AddFace(pb, (j + 1) % nt, j)
        zc = float(np.mean(Z[-1]))
        pt = me.Vertices.Add(0.0, 0.0, zc)
        top = (R - 1) * nt
        for j in range(nt):
            me.Faces.AddFace(pt, top + j, top + (j + 1) % nt)
        at = r3.ObjectAttributes(); at.LayerIndex = 0; at.Name = "SPIRAL COLUMN"
        f.Objects.AddMesh(me, at)
        # V bit tip path (the 4th-axis path itself)
        phis = np.linspace(-0.3, PHI_END + 0.3, 6000)
        rv = r_valley(phis); zv = Zh(phis)
        pl = r3.Polyline([r3.Point3d(float(r * math.cos(p)), float(r * math.sin(p)), float(z)) for p, r, z in zip(phis, rv, zv)])
        at = r3.ObjectAttributes(); at.LayerIndex = 1; at.Name = "V90 VALLEY PATH (tip)"
        at.SetUserString("tool", "90 deg V, 1/2 dia, radial"); at.SetUserString("turns", "%.1f" % N_TURNS)
        f.Objects.AddCurve(pl.ToPolylineCurve(), at)
        f.Write(sys.argv[1], 7)
