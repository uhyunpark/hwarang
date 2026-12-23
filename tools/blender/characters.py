"""Procedural characters + weapons.  Blender -b --python tools/blender/characters.py -- [names...] [--shots] [--check]
Everything is authored in glTF space (Y up, facing +Z, character's left = +X) and converted on mesh creation.
Angles around the body: 0 = front, +90 deg = character's left."""
import bpy, sys, os, math, random
import numpy as np
from mathutils import Vector, Quaternion
from mathutils.bvhtree import BVHTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT, SHOTS = os.path.join(ROOT, 'public/models'), os.path.join(ROOT, '.shots/characters')
D = math.pi / 180
UP = np.array([0., 1., 0.])

# ------------------------------------------------------------------ skeleton
BONES = [('root', None, (0, 0, 0)), ('hips', 'root', (0, .95, 0)), ('spine', 'hips', (0, 1.08, 0)),
         ('chest', 'spine', (0, 1.25, 0)), ('neck', 'chest', (0, 1.48, 0)), ('head', 'neck', (0, 1.56, 0))]
for s_, k_ in (('L', 1), ('R', -1)):
    BONES += [(f'upperArm_{s_}', 'chest', (.19 * k_, 1.42, 0)), (f'lowerArm_{s_}', f'upperArm_{s_}', (.19 * k_, 1.14, 0)),
              (f'hand_{s_}', f'lowerArm_{s_}', (.19 * k_, .88, 0)), (f'upperLeg_{s_}', 'hips', (.10 * k_, .92, 0)),
              (f'lowerLeg_{s_}', f'upperLeg_{s_}', (.10 * k_, .50, 0)), (f'foot_{s_}', f'lowerLeg_{s_}', (.10 * k_, .09, 0))]
BONES += [('skirtF', 'hips', (0, .95, .12)), ('skirtB', 'hips', (0, .95, -.12)), ('skirtL', 'hips', (.15, .95, 0)),
          ('skirtR', 'hips', (-.15, .95, 0)), ('ribbon1', 'head', (0, 1.62, -.12)), ('ribbon2', 'ribbon1', (0, 1.42, -.12)),
          ('ribbon3', 'ribbon2', (0, 1.22, -.12)), ('cape1', 'chest', (0, 1.42, -.14)), ('cape2', 'cape1', (0, 1.05, -.17))]

# ------------------------------------------------------------------ maths
def ss(a, b, x):
    t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t)
def lerp(a, b, t): return a + (b - a) * t
def bump(x, c, w): return math.exp(-((x - c) / w) ** 2)
def unit(v): return v / (np.linalg.norm(v) + 1e-12)
def lin(h):
    if not isinstance(h, str): return np.array(h, float)
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return np.array([x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c])

def pchip(keys, k):
    """Monotone cubic through rows of `keys`, k steps per interval."""
    K = np.array(keys, float); n = len(K); d = np.diff(K, axis=0); m = np.zeros_like(K)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        a, b = d[i - 1], d[i]
        m[i] = np.where(a * b > 0, 2 * a * b / np.where(a + b == 0, 1, a + b), 0)
    return hermite(K, m, k)
def smooth(pts, k):
    """Catmull-Rom path."""
    K = np.array(pts, float); m = np.gradient(K, axis=0) if len(K) > 2 else np.repeat(np.diff(K, axis=0), 2, 0)
    return hermite(K, m, k)
def hermite(K, m, k):
    out = []
    for i in range(len(K) - 1):
        for j in range(k):
            t = j / k; t2, t3 = t * t, t ** 3
            out.append((2*t3 - 3*t2 + 1) * K[i] + (t3 - 2*t2 + t) * m[i] + (3*t2 - 2*t3) * K[i+1] + (t3 - t2) * m[i+1])
    return np.array(out + [K[-1]])

def ell(th, rx, rf, rb, p=2):
    s, c = math.sin(th), math.cos(th)
    return math.copysign(abs(s) ** (2 / p), s) * rx, math.copysign(abs(c) ** (2 / p), c) * (rf if c > 0 else rb)

class Surf:
    """Body of (y, rx, rfront, rback, cz) keys, callable as T(theta, y, grow)."""
    def __init__(s, keys, p=2.3):
        t = pchip(sorted(keys), 8); s.t, s.p = t, p
    def __call__(s, th, y, g=0):
        r = [np.interp(y, s.t[:, 0], s.t[:, i]) for i in range(1, 5)]
        x, z = ell(th, r[0] + g, r[1] + g, r[2] + g, s.p)
        return np.array([x, y, z + r[3]])
    def patch(s, t0, t1, y0, y1):
        """S(u,v) in 0..1; the bounds may be functions (theta bounds of v, y bounds of u)."""
        f = lambda a, x: a(x) if callable(a) else a
        return lambda u, v: s(lerp(f(t0, v), f(t1, v), u) * D, lerp(f(y0, u), f(y1, u), v))

def normal(S, u, v, ref=None, e=2e-3):
    u0, u1, v0, v1 = max(0, u - e), min(1, u + e), max(0, v - e), min(1, v + e)
    n = unit(np.cross(S(u1, v) - S(u0, v), S(u, v1) - S(u, v0))); p = S(u, v)
    r = p - (np.array([0, p[1], 0]) if ref is None else np.array(ref, float))
    return n if n @ r >= 0 else -n

# ------------------------------------------------------------------ weights: p -> {bone: w}
def chain(first, *joints):
    """joints = (bone, y, half blend width), ordered away from `first`: upward for the spine, downward otherwise."""
    def f(p):
        out, rest = {}, 1.
        prev = first
        for b, y, h in joints:
            t = ss(y - h, y + h, p[1]) if up else 1 - ss(y - h, y + h, p[1])
            out[prev] = out.get(prev, 0) + rest * (1 - t); rest *= t; prev = b
        out[prev] = out.get(prev, 0) + rest; return out
    up = joints[0][0] == 'spine'
    return f
_torso = chain('hips', ('spine', 1.08, .06), ('chest', 1.25, .07), ('neck', 1.505, .025), ('head', 1.56, .025))
def W_torso(p):
    w = _torso(p); k = .35 * ss(.12, .2, abs(p[0])) * ss(1.34, 1.42, p[1])
    if k > 0:
        w = {b: x * (1 - k) for b, x in w.items()}; w['upperArm_L' if p[0] > 0 else 'upperArm_R'] = k
    return w
def W_arm(s): return chain(f'upperArm_{s}', (f'lowerArm_{s}', 1.14, .055), (f'hand_{s}', .88, .015))
def W_sleeve(s): return chain(f'upperArm_{s}', (f'lowerArm_{s}', 1.14, .06))
def W_leg(s): return chain('hips', (f'upperLeg_{s}', .91, .06), (f'lowerLeg_{s}', .50, .075), (f'foot_{s}', .085, .03))
W_ribbon = chain('head', ('ribbon1', 1.62, .03), ('ribbon2', 1.42, .07), ('ribbon3', 1.22, .07))
W_cape = chain('chest', ('cape1', 1.38, .07), ('cape2', 1.05, .13))
def W_skirt(p):
    t = 1 - ss(.86, .99, p[1]); th = math.atan2(p[0], p[2])
    d = {b: max(0, math.cos(th - a)) ** 1.6 for b, a in (('skirtF', 0), ('skirtL', math.pi/2), ('skirtB', math.pi), ('skirtR', -math.pi/2))}
    k = sum(d.values()); leg = .6 * t * (1 - ss(.80, .93, p[1])) * abs(math.cos(th)) ** .5; l = ss(-.09, .09, p[0])   # partly carried by the thighs
    return {'hips': 1 - t, 'upperLeg_L': leg * l, 'upperLeg_R': leg * (1 - l), **{b: (t - leg) * x / k for b, x in d.items()}}
def mix(a, b, t):
    def f(p):
        o = {}
        for w, k in ((a, 1 - t), (b, t)):
            for n, x in (w(p) if callable(w) else {w: 1}).items(): o[n] = o.get(n, 0) + x * k
        return o
    return f

# ------------------------------------------------------------------ builder
class Build:
    def __init__(s, mats):
        s.mats, s.names = mats, list(mats); s.v, s.f, s.m, s.w, s.c = [], [], [], [], []; s.mir = False
        s.rng = random.Random(7)
    def add(s, v, f, mat, W, col=None, closed=False):
        v = [np.array(p, float) for p in v]
        if closed:   # orient by signed volume
            c = sum(v) / len(v)
            vol = sum((v[q[0]] - c) @ np.cross(v[q[i]] - c, v[q[i+1]] - c) for q in f for i in range(1, len(q) - 1))
            if vol < 0: f = [q[::-1] for q in f]
        base = lin(s.mats[mat][0]); n = len(s.v)
        for i, p in enumerate(v):
            c = col(p) if callable(col) else col[i] if isinstance(col, list) else col
            s.c.append(np.ones(3) if c is None else np.minimum(1, lin(c) / base))
            if s.mir: p = p * (-1, 1, 1)
            s.w.append(W(p) if callable(W) else {W: 1.}); s.v.append(p)
        s.f += [tuple(n + i for i in (q[::-1] if s.mir else q)) for q in f]; s.m += [s.names.index(mat)] * len(f)

    def loft(s, rings, mat, W, col=None):
        """Closed skin over equal-length rings, both ends capped."""
        n = len(rings[0]); v = [p for r in rings for p in r]; f = []
        for i in range(len(rings) - 1):
            for j in range(n): k = (j + 1) % n; f.append((i*n + j, i*n + k, i*n + n + k, i*n + n + j))
        for r, o in ((rings[0], 0), (rings[-1], (len(rings) - 1) * n)):
            c = len(v); v.append(sum(r) / n)
            for j in range(n): t = (c, o + (j + 1) % n, o + j); f.append(t if o == 0 else t[::-1])
        s.add(v, f, mat, W, col, True)

    def limb(s, keys, mat, W, col=None, n=20, k=3, fold=None, p=2.0):
        """keys = (x, y, z, rx, rfront, rback); fold(theta, y) scales the radius."""
        R = []
        for x, y, z, a, b, c in pchip(keys, k):
            r = []
            for j in range(n):
                th = 2 * math.pi * j / n; g = fold(th, y) if fold else 1; dx, dz = ell(th, a, b, c, p)
                r.append(np.array([x + dx * g, y, z + dz * g]))
            R.append(r)
        s.loft(R, mat, W, col)

    def tube(s, path, rad, mat, W, col=None, n=8, k=4, ref=(0, 0, 1), sq=2):
        """Swept ellipse. rad = [(across, along ref)] keys matching path keys."""
        P = smooth(path, k); r = pchip([(a, a) if np.isscalar(a) else a for a in rad], k); T = np.gradient(P, axis=0); R = []
        for q, t, (a, b) in zip(P, T, r):
            t = unit(t); x = np.cross(np.array(ref, float), t)
            x = unit(x if np.linalg.norm(x) > 1e-3 else np.cross((1, 0, .01), t)); y = np.cross(t, x)
            R.append([q + x * e[0] + y * e[1] for e in (ell(2 * math.pi * (j + .5) / n, a, b, b, sq) for j in range(n))])
        s.loft(R, mat, W, col)

    def shell(s, S, nu, nv, mat, W, col=None, off=0, th=.006, wrap=False, back=True, rim=True, col_in=None, ref=None):
        """Cloth of real thickness over S(u,v)."""
        m = nu if wrap else nu + 1; O, I = [], []
        for i in range(nv + 1):
            for j in range(m):
                u, v = j / nu, i / nv; p = S(u, v); q = normal(S, u, v, ref); O.append(p + q * (off + th)); I.append(p + q * off)
        g = lambda i, j: i * m + (j % m); N = len(O); f = []
        a, b, c = O[g(0, 0)], O[g(0, 1)], O[g(1, 0)]
        fl = np.cross(b - a, c - a) @ normal(S, .5 / nu, .5 / nv, ref) < 0
        F = lambda *q: f.append(q[::-1] if fl else q)
        for i in range(nv):
            for j in range(nu):
                a, b, c, d = g(i, j), g(i, j+1), g(i+1, j+1), g(i+1, j); F(a, b, c, d)
                if back: F(N + d, N + c, N + b, N + a)
            if rim and not wrap: F(g(i, 0), g(i+1, 0), N + g(i+1, 0), N + g(i, 0)); F(g(i+1, nu), g(i, nu), N + g(i, nu), N + g(i+1, nu))
        for j in range(nu if rim else 0): F(g(0, j+1), g(0, j), N + g(0, j), N + g(0, j+1)); F(g(nv, j), g(nv, j+1), N + g(nv, j+1), N + g(nv, j))
        if not (back or rim): I = []
        if col_in: col = [col(p) if callable(col) else col for p in O] + [col_in] * N
        s.add(O + I, f, mat, W, col)

    def strap(s, T, pts, w, th, mat, W, col=None, off=0, k=4):
        """Flat band following (theta deg, y) keys on surface T."""
        P = smooth(pts, k); C = [T(a * D, y) for a, y in P]; tan = np.gradient(np.array(C), axis=0); R = []
        for (a, y), c, t in zip(P, C, tan):
            e = .02; n = unit(np.cross(T(a*D + e, y) - T(a*D - e, y), T(a*D, y + .004) - T(a*D, y - .004)))
            if n @ (c - np.array([0, c[1], 0])) < 0: n = -n
            x = unit(np.cross(n, unit(t))); o = c + n * off
            R.append([o - x*w/2, o - x*w*.42 + n*th, o + x*w*.42 + n*th, o + x*w/2])
        s.loft(R, mat, W, col)

    def lamellar(s, S, cols, rows, mat, W, col, off=.004, lift=.008, lace=None, wrap=False, ref=None, var=.16):
        """Rows of individual iron/leather lamellae over S; v runs top -> bottom."""
        for r in range(rows):
            for c in range(cols):
                uc, vc = (c + .5) / cols, (r + .5) / rows; hu, hv = .54 / cols, .60 / rows
                P = [(-1, -1), (0, -1), (1, -1), (1, .55), (.55, 1), (0, 1), (-.55, 1), (-1, .55)]; O, I = [], []
                for a, b in P:
                    u, v = uc + a * hu, vc + b * hv; u = u % 1 if wrap else min(1, max(0, u)); v = min(1, max(0, v))
                    p, n = S(u, v), normal(S, u, v, ref); h = off + lift * (b + 1) / 2
                    O.append(p + n * (h + .0035 + (.004 if a == 0 else 0))); I.append(p + n * (h - .004))
                f = [(0, 1, 5, 6, 7), (1, 2, 3, 4, 5)] + [(i, i + 1, i + 9, i + 8) for i in (3, 4, 5)]
                nn = normal(S, uc, vc, ref)
                if np.cross(O[1] - O[0], O[5] - O[0]) @ nn < 0: f = [q[::-1] for q in f]
                w = W(S(uc, vc) * ((-1, 1, 1) if s.mir else 1)) if callable(W) else {W: 1.}
                s.add(O + I, f, mat, lambda p, w=w: w, lin(col) * (1 + s.rng.uniform(-var, var)))
            if lace:
                v = (r + .16) / rows; q = lambda u, t, v=v: S(u, min(1, v + (t - .5) * .16 / rows))
                s.shell(q, cols, 1, lace[0], W, lace[1], off=off + .0045, th=.004, wrap=wrap, back=False, rim=False, ref=ref)

# ------------------------------------------------------------------ shared anatomy
class Head:
    KEYS = [(1.506, .012, .050, .010, .012), (1.512, .030, .066, .022, .004), (1.525, .046, .077, .036, 0), (1.545, .058, .081, .052, 0),
            (1.565, .066, .083, .068, 0), (1.59, .0715, .084, .083, 0), (1.62, .0745, .085, .092, 0), (1.65, .0755, .087, .095, 0),
            (1.685, .071, .080, .089, -.002), (1.715, .057, .062, .071, -.005), (1.735, .036, .038, .046, -.008), (1.745, .010, .010, .014, -.010)]
    def __init__(s, jaw=1., brow=1.):
        s.T = Surf([(y, rx * (1 + (jaw - 1) * (1 - ss(1.55, 1.61, y))), a, b, c) for y, rx, a, b, c in s.KEYS], 2.12); s.brow = brow
    def pt(s, th, y):
        p = s.T(th, y); x = abs(p[0])
        if p[2] > 0:
            z  = .020 * bump(x, 0, .0095) * ss(1.640, 1.590, y) * (1 - ss(1.584, 1.574, y))        # nose
            z += .006 * bump(x, .009, .007) * bump(y, 1.584, .007)                                 # nostrils
            z += .005 * bump(x, 0, .012) * bump(y, 1.638, .014)
            z -= .0125 * bump(x, .031, .0165) * bump(y, 1.627, .0125)                              # sockets
            z += .0045 * s.brow * bump(x, .026, .026) * bump(y, 1.650, .009)                       # brow
            z += .0045 * bump(x, .046, .016) * bump(y, 1.600, .015)                                # cheekbone
            z -= .004 * bump(x, .047, .016) * bump(y, 1.562, .014)
            z += .0026 * bump(x, 0, .024) * (bump(y, 1.561, .006) + 1.1 * bump(y, 1.550, .006))  # lips
            z += .006 * bump(x, 0, .020) * bump(y, 1.522, .010)                                    # chin
            p[2] += z
        return p
    def front(s, x, y, o=0):
        """Point on the face at given x."""
        lo, hi = 0, math.pi / 2
        for _ in range(24):
            m = (lo + hi) / 2
            if s.pt(m, y)[0] < abs(x): lo = m
            else: hi = m
        p = s.pt(lo, y); return np.array([x, y, p[2] + o])

def head(b, h, skin, lip, eye='#1a1210', browc='#1c1412', stubble=None, stern=1., eye_h=1.):
    n = 32; ths = [math.pi * (t := 2 * j / n - 1) * (.42 + .58 * abs(t) ** 1.2) for j in range(n)]   # denser at the face
    ys = np.concatenate([np.linspace(1.507, 1.545, 5), np.linspace(1.5505, 1.655, 18), (1.68, 1.71, 1.744)])
    base = lin(skin)
    def col(p):
        x, y, z = abs(p[0]), p[1], p[2]; c = base.copy()
        if z > .05:
            k = ss(.022, .014, x) * max(bump(y, 1.5605, .0045), bump(y, 1.5505, .0045)); c = lerp(c, lin(lip), .55 * min(1, k))
            c = c * (1 - .28 * bump(x, .031, .017) * bump(y, 1.632, .012))
            c = c * lerp(np.ones(3), np.array([1, .86, .82]), bump(x, .042, .02) * bump(y, 1.592, .016))
        if stubble and z > -.01:
            k = max(ss(1.545, 1.53, y), ss(.024, .034, x) * ss(1.585, 1.56, y), bump(y, 1.570, .005) * ss(.026, .016, x) * (z > .06)); c = lerp(c, lin(stubble), .6 * k)
        return c
    b.loft([[h.pt(t, y) for t in ths] for y in ys], 'skin', 'head', col)
    b.limb([(0, 1.56, -.012, .046, .046, .046), (0, 1.52, -.012, .047, .048, .048), (0, 1.47, -.010, .056, .052, .056)], 'skin', _torso, base * .92, n=16, k=2)
    b.tube([h.front(x, 1.5556 - .0016 * (1 - (x / .022) ** 2), .0004) for x in (-.022, -.011, 0, .011, .022)], [.0004, .0015, .0019, .0015, .0004], 'hair', 'head', '#4a2620', n=5, k=1)
    for m in (False, True):
        b.mir = m
        def lid(t0, t1, w=.0145, cx=.0315, cy=1.6265):
            def S(u, v):
                a = 2 * u - 1; arc = (1 - abs(a) ** 2.2); x = cx + a * w
                return h.front(x, cy + a * .0016 + lerp(t0, t1, v) * arc * eye_h, .0008)
            return S
        F = (0, 1.6265, 0)
        b.shell(lid(-.0052, .0060), 8, 3, 'skin', 'head', '#efe5da', th=.0012, back=False, ref=F)
        b.shell(lid(-.0046, .0060, .0062, .0305), 6, 3, 'hair', 'head', eye, off=.0012, th=.0010, back=False, ref=F)
        b.shell(lid(.0044, .0082, .0165), 8, 1, 'hair', 'head', browc, off=.0008, th=.0022, back=False, ref=F)
        def Br(u, v):
            x = lerp(.0125, .0515, u); y = 1.6425 + .0085 * stern * ss(0, .7, u) - .005 * ss(.7, 1, u) + (v - .5) * .0088 * (1 - .75 * u ** 2)
            return h.front(x, y, .0006)
        b.shell(Br, 8, 1, 'hair', 'head', browc, th=.0028, back=False, ref=F)
        # ear
        b.tube([(.070, 1.640, -.004), (.081, 1.641, -.014), (.083, 1.620, -.013), (.077, 1.598, -.003), (.070, 1.594, .002)],
               [.004, .008, .008, .006, .003], 'skin', 'head', base * .9, n=6, k=2, ref=(1, 0, 0))
    b.mir = False

def hand(b, s, skin):
    """Fist closed round a grip that runs along Z through (.19, .80, 0)."""
    b.mir = s == 'R'; w = f'hand_{s}'
    b.limb([(.19, .925, 0, .024, .029, .029), (.19, .895, 0, .023, .028, .028), (.196, .872, 0, .023, .034, .032), (.206, .845, .001, .020, .041, .038),
            (.2135, .82, .001, .016, .043, .040), (.2155, .798, .001, .013, .041, .039), (.213, .786, .001, .008, .036, .034)], 'skin', W_arm(s), skin, n=10, k=1, p=2.5)
    for i, z in enumerate((.031, .0105, -.0100, -.0295)):
        r = .0280; a = [15, -35, -85, -135, -180, -215]; rr = .0116 - .0009 * (i == 3)
        b.tube([(.19 + r * math.cos(t * D), .80 + r * math.sin(t * D), z) for t in a], [rr * .9, rr, rr, rr, rr * .95, rr * .7], 'skin', w, lin(skin) * (.97 - .05 * (i % 2)), n=5, k=1)
    b.tube([(.203, .858, .030), (.186, .846, .041), (.169, .829, .036), (.1605, .815, .018), (.1600, .808, .004)], [.012, .0135, .012, .011, .007], 'skin', w, skin, n=6, k=1)
    b.mir = False

def shoe(b, s, col, sole, mat='leather'):
    b.mir = s == 'R'; R = []
    for z, w, h, y0 in pchip([(-.078, .016, .045, .012), (-.070, .030, .080, .002), (-.040, .038, .112, 0), (.005, .0405, .118, 0), (.045, .043, .094, 0),
                              (.09, .047, .066, 0), (.135, .045, .053, .001), (.172, .034, .046, .007), (.195, .018, .034, .019), (.205, .005, .014, .032)], 1):
        r = []
        for j in range(12):
            x, y = ell(2 * math.pi * j / 12, w, h / 2, h / 2, 2.7); r.append(np.array([.10 + x + .018 * max(0, z) / .2, y0 + h / 2 + y, z]))
        R.append(r)
    b.loft(R, mat, f'foot_{s}', lambda p: sole if p[1] < .016 + max(0, p[2] - .15) * .35 else col)
    b.mir = False

def leg(b, s, mat, col, wrap_mat, wrap_col, cord_mat, cord_col, wide=1., bind=.315):
    """Wide trousers bloused over a binding, wrapped shin."""
    b.mir = s == 'R'; k = wide; ph = 0 if s == 'L' else 1.7
    def fold(th, y):
        a = .045 * bump(y, bind + .05, .055) + .022 * bump(y, .52, .10) + .012
        return 1 + a * math.sin(6 * th + 9 * y + ph) + .6 * a * math.sin(5 * th - 17 * y + 2 * ph)
    b.limb([(.088, .985, -.004, .055, .07, .08), (.092, .95, -.004, .083, .098, .108), (.096, .88, -.002, .087, .102, .106), (.101, .78, 0, .092*k, .108*k, .108*k), (.104, .66, .002, .092*k, .104*k, .102*k),
            (.104, .57, .004, .088*k, .099*k, .097*k), (.104, .535, .005, .087*k, .098*k, .096*k), (.104, .50, .006, .087*k, .097*k, .095*k), (.104, .47, .004, .088*k, .096*k, .097*k), (.104, .44, .002, .089*k, .095*k, .1*k), (.103, bind + .055, -.004, .088*k, .092*k, .102*k),
            (.102, bind + .018, -.004, .076*k, .080*k, .088*k), (.101, bind, -.004, .054, .055, .060), (.100, bind - .03, -.004, .046, .046, .052)],
           mat, W_leg(s), col, n=18, k=2, fold=fold)
    keys = [(.100, bind + .012, -.006, .050, .051, .058)]
    y = bind + .012; i = 0
    while y > .125:   # overlapping wraps
        t = (y - .1) / (bind - .1); r = lerp(.037, .052, max(0, t) ** .8); keys += [(.10, y - .004, -.006 * t, r, r, r * lerp(1, 1.14, t)), (.10, y - .031, -.006 * t, r * .955, r * .955, r * lerp(.95, 1.08, t))]; y -= .035
    keys.append((.10, .085, 0, .036, .040, .038))
    b.limb(keys, wrap_mat, W_leg(s), wrap_col, n=11, k=1)
    for yy, r in ((bind, .058), (bind - .022, .055)):
        b.limb([(.10, yy + .008, -.005, r - .006, r - .006, r), (.10, yy + .005, -.005, r + .003, r + .003, r + .009), (.10, yy - .005, -.005, r + .003, r + .003, r + .009), (.10, yy - .008, -.005, r - .006, r - .006, r)], cord_mat, W_leg(s), cord_col, n=11, k=1)
    b.tube([(.158, bind - .005, .012), (.170, bind - .04, .016), (.166, bind - .10, .012)], [(.003, .008), (.003, .011), (.002, .012)], cord_mat, f'lowerLeg_{s}', cord_col, n=6, k=3)
    b.mir = False

def sleeve(b, s, mat, col, kind='flare', r=1., trim=None, bulk=1.):
    """kind 'flare' = open bell with a lip, 'bound' = bloused into a bracer at y 1.03."""
    b.mir = s == 'R'; q = bulk; ph = .6 if s == 'L' else 2.2
    top = [(.166, 1.488, -.004, .022, .024, .026), (.174, 1.476, -.004, .041, .043, .046), (.183, 1.450, -.003, .060, .061, .064), (.189, 1.42, -.002, .071*q, .073*q, .075*q),
           (.191, 1.36, 0, .067*q, .072*q, .073*q), (.192, 1.28, 0, .061*q, .066*q, .067*q), (.192, 1.20, -.001, .058*q, .062*q, .064*q), (.192, 1.17, -.002, .0575*q, .061*q, .066*q), (.192, 1.14, -.003, .058*q, .060*q, .068*q), (.192, 1.11, -.003, .0585*q, .061*q, .070*q)]
    if kind == 'flare':
        top += [(.193, 1.08, -.004, .058, .063, .072), (.195, 1.00, -.007, .058, .068, .083), (.197, .93, -.012, .057, .074, .100), (.198, .888, -.016, .056, .078, .112),
                (.198, .880, -.016, .051, .073, .107), (.197, .895, -.014, .049, .070, .102), (.194, .97, -.006, .044, .056, .070), (.192, 1.03, -.002, .035, .04, .045)]
    else:
        top += [(.192, 1.09, -.004, .061*q, .063*q, .071*q), (.192, 1.055, -.005, .062*q, .064*q, .070*q), (.191, 1.032, -.003, .054*q, .056*q, .060*q), (.190, 1.018, -.001, .040, .042, .043), (.190, .98, 0, .036, .038, .038)]
    def fold(th, y):
        a = .014 + .065 * bump(y, 1.15, .08) + (.045 * ss(1.05, .9, y) if kind == 'flare' else .05 * bump(y, 1.06, .03))
        return 1 + a * (.6 * math.sin(4 * th + 26 * y + ph) + .5 * math.sin(5 * th - 22 * y + 2 * ph))
    b.limb(top, mat, W_sleeve(s), col, n=16, k=2, fold=fold)
    if kind == 'flare' and trim:
        b.limb([(.198, .916, -.013, .054, .072, .100), (.1985, .912, -.0135, .0605, .0795, .110), (.199, .884, -.0165, .0605, .083, .118), (.198, .880, -.016, .053, .075, .108)], trim[0], W_sleeve(s), trim[1], n=16, k=1, fold=fold)
    b.mir = False

def bracer(b, s, mat, col, edge_mat, edge_col, cords=None):
    b.mir = s == 'R'; W = f'lowerArm_{s}'
    b.limb([(.19, 1.036, -.001, .040, .042, .043), (.19, 1.034, -.001, .0475, .049, .050), (.19, .97, 0, .043, .045, .045), (.19, .90, 0, .0345, .038, .038), (.19, .896, 0, .028, .031, .031)], mat, W, col, n=12, k=1)
    for y, r in ((1.030, .0485), (.905, .036)):
        b.limb([(.19, y + .008, 0, r - .004, r, r), (.19, y + .006, 0, r + .003, r + .006, r + .006), (.19, y - .006, 0, r + .002, r + .005, r + .005), (.19, y - .008, 0, r - .004, r, r)], edge_mat, W, edge_col, n=12, k=1)
    if cords:
        for y in (1.003, .980, .957, .934): b.limb([(.19, y + .004, 0, .040, .043, .043), (.19, y, 0, .0485 - (1.0 - y) * .10, .050 - (1.0 - y) * .10, .050 - (1.0 - y) * .10), (.19, y - .004, 0, .038, .041, .041)], cords[0], W, cords[1], n=10, k=1)
    b.mir = False

def skirt(T, y0, y1, rx, rf, rb, t0, t1, amp=.05, k=9, ph=0, cz=0, wave=None):
    """S(u,v) hanging from T at y0 to an ellipse at y1; wave(theta deg) offsets the hem."""
    def S(u, v):
        d = lerp(t0, t1, u); th = d * D; a = T(th, y0); x, z = ell(th, rx, rf, rb, 2.2); e = v ** .68
        g = 1 + amp * ss(0, .9, v) * math.sin(k * th + ph + v) + .4 * amp * v * math.sin(1.9 * k * th + 2 * ph)
        yb = y1 + (wave(d) if wave else 0)
        return np.array([lerp(a[0], x, e) * g, lerp(y0, yb, v), lerp(a[2], z + cz, e) * g])
    return S

def ring(b, T, y0, y1, off, th, mat, W, col, n=28):
    b.shell(T.patch(0, 360, y1, y0), n, 1, mat, W, col, off=off, th=th, wrap=True, back=False)

def stud(b, p, n, w, h, t, mat, W, col, up=UP):
    """Small bevelled plaque on a surface."""
    n = unit(n); x = unit(np.cross(up, n)); y = np.cross(n, x); p = np.array(p)
    R = [[p + x * a * w * k / 2 + y * c * h * k / 2 + n * d for a, c in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for k, d in ((1, -t), (1, t * .6), (.7, t))]
    b.loft(R, mat, W, col)

def ball(b, c, r, mat, W, col, n=8):
    r = (r,) * 3 if np.isscalar(r) else r
    b.loft([[np.array([c[0] + r[0] * math.sin(a) * math.sin(t), c[1] + r[1] * math.cos(a), c[2] + r[2] * math.sin(a) * math.cos(t)]) for t in np.linspace(0, 2*math.pi, n, False)] for a in np.linspace(.25, math.pi - .25, 5)], mat, W, col)

def helmet(b, col, band_mat, band_col, top=1.85, base=1.660, rx=.092, rz=.107, plates=12, peak=True):
    """Conical helmet of vertical plates."""
    n = plates * 3; R = []
    for y, k in pchip([(base, 1), (base + .03, .995), (lerp(base, top, .4), .84), (lerp(base, top, .7), .50), (lerp(base, top, .9), .20), (top, .10)], 1):
        R.append([])
        for j in range(n):
            th = 2 * math.pi * j / n; g = k + (.030 if j % 3 == 0 else .010 if j % 3 == 1 else 0) * min(1, k * 1.4); R[-1].append(np.array([rx * g * math.sin(th), y, (rz * g) * math.cos(th) - .006 - (1 - k) * .006]))
    b.loft(R, 'iron', 'head', lambda p: col)
    B = Surf([(base - .03, rx + .001, rz + .001, rz + .001, -.006), (base + .04, rx * .985, rz * .985, rz * .985, -.006)], 2)
    b.shell(B.patch(0, 360, lambda u: base + .022, lambda u: base - .012 - (.016 * bump(min(u, 1 - u), 0, .05) if peak else 0)), 32, 1, band_mat, 'head', band_col, off=.003, th=.006, wrap=True, back=False)
    for a in range(0, 360, 30): p = B(a * D, base + .006); stud(b, p + unit(p * (1, 0, 1)) * .010, p * (1, 0, 1), .009, .009, .003, 'iron', 'head', lin(col) * 1.2)

def neckguard(b, col, rows, t0=62, y0=1.652, y1=1.50, r0=.100, r1=.150, lace=None, cols=18, mat='iron'):
    S = lambda u, v: (lambda th: np.array([math.sin(th) * lerp(r0, r1, v ** 1.3), lerp(y0, y1, v), math.cos(th) * lerp(r0 + .012, r1, v ** 1.3) - .008 - .012 * v]))(lerp(t0, 360 - t0, u) * D)
    W = mix('head', 'chest', 0); b.shell(S, 14, 1, 'leather', W, '#2a2019', off=-.005, th=.005); b.lamellar(S, cols, rows, mat, W, col, lift=.007, lace=lace)

def hairdo(b, h, line, col, off=.012, mat='hair'):
    """Hair shell from a hairline y(theta deg) to the crown."""
    def S(u, v):
        d = 360 * u - 180; th = d * D; y = lerp(line(abs(d)), 1.7445, v ** .9); p = h.T(th, y); k = ss(0, .12, v)
        c = np.array([0, 1.62, -.005]); q = unit(p - c); return p + q * (.002 + off * k + .0022 * math.sin(15 * th + 3 * v) * k * (1 - v))
    b.shell(S, 32, 6, mat, 'head', col, th=.003, wrap=True, back=False, ref=(0, 1.62, 0))
    ball(b, (0, 1.744, -.010), (.026, .017, .028), mat, 'head', col)

def scabbard(b, mats, L=.80, wd=.022, body='leather', bc='#2b1512', fit='gilt', fc='#c79a3b'):
    a, d = np.array([.222, 1.005, .115]), unit(np.array([.05, -.44, -.70])); ref = np.cross(d, (1, 0, 0))
    P = lambda t: a + d * t
    tb = lambda t0, t1, r, m, c, e=0: b.tube([P(t0), P(lerp(t0, t1, .5)), P(t1)], [(r * .55, r), (r * .55 , r), (r * .55 - e, r - e)], m, 'hips', c, n=10, k=2, ref=ref, sq=2.6)
    tb(0, L, wd, body, bc)
    for t0, t1 in ((-.004, .055), (.15, .175), (.33, .355), (L - .09, L + .012)): tb(t0, t1, wd + .0035, fit, fc)
    for t in (.162, .342):
        q = P(t); b.tube([q + (0, .018, 0), q + (-.022, .06, .015), (.165, 1.02, q[2] * .45 + .02)], [(.003, .007)] * 3, 'leather', 'hips', '#3a2218', n=6, k=3)

def tassels(b, pts, mat, W, col, wd=.05, th=.004, k=3, ref=(0, 0, 1)):
    b.tube(pts, [(wd * .35, th)] + [(wd / 2 * lerp(.8, 1.1, i / len(pts)), th) for i in range(1, len(pts))], mat, W, col, n=6, k=k, ref=ref, sq=3.5)

# ------------------------------------------------------------------ hwarang
IVORY, CRIM, GILT, JADE = '#eadfc6', '#a8262b', '#c79a3b', '#5e8c7a'
def hwarang():
    b = Build({'skin': ('#f3e6d8', .7, 0), 'hair': ('#3a2f2c', .62, 0), 'cloth_ivory': ('#f4ecda', .86, 0), 'cloth_crimson': ('#b52a2f', .8, 0),
               'leather': ('#6a4230', .66, 0), 'gilt': ('#d8ab4a', .42, .6), 'jade': ('#6fa48f', .3, 0)})
    skin = '#e2b591'; h = Head(.94, .8); head(b, h, skin, '#c4846a', stern=.8, eye_h=1.25)
    T = Surf([(1.56, .052, .050, .054, -.012), (1.53, .058, .056, .062, -.012), (1.505, .092, .064, .076, -.010), (1.478, .148, .074, .086, -.006), (1.44, .178, .088, .096, -.003), (1.38, .180, .104, .103, 0),
              (1.30, .170, .112, .102, 0), (1.20, .150, .102, .092, 0), (1.10, .132, .092, .084, .002), (1.03, .130, .092, .086, .002), (.97, .142, .100, .100, 0), (.90, .155, .110, .115, 0)])
    dirt = lambda p: lerp(lin(IVORY) * .82, lin(IVORY), ss(.1, .6, p[1]))
    for s in 'LR':
        leg(b, s, 'cloth_ivory', dirt, 'leather', '#4a2f26', 'cloth_crimson', CRIM, wide=1.06); shoe(b, s, '#33231d', '#1d1512'); hand(b, s, skin)
    b.shell(T.patch(0, 360, 1.512, .98), 26, 11, 'cloth_ivory', W_torso, IVORY, th=.004, wrap=True, back=False)
    # collar: skin V, white under-collar, crimson-edged ivory bands, left over right
    b.shell(T.patch(lambda v: -44 * (1 - v) ** .8, lambda v: 44 * (1 - v) ** .8, 1.55, 1.365), 8, 8, 'skin', W_torso, skin, off=.0045, th=.002, back=False)
    R_, L_ = [(182, 1.545), (120, 1.54), (75, 1.525), (42, 1.485), (17, 1.42), (-8, 1.345), (-36, 1.24), (-62, 1.11), (-70, 1.05)], None
    L_ = [(-a, y) for a, y in R_]
    b.strap(T, [(a * .93, y + .008) for a, y in L_[:7]], .034, .006, 'cloth_ivory', W_torso, '#fbf6ea', off=.003)
    b.strap(T, [(a * .93, y + .008) for a, y in R_[:7]], .034, .006, 'cloth_ivory', W_torso, '#fbf6ea', off=.004)
    b.strap(T, L_[:8], .036, .008, 'cloth_crimson', W_torso, '#7f1c22', off=.004); b.strap(T, R_, .036, .008, 'cloth_crimson', W_torso, '#7f1c22', off=.008)
    # jacket peplum
    b.shell(skirt(T, 1.03, .79, .196, .160, .146, 0, 360, .022, 8, .4), 36, 5, 'cloth_ivory', W_skirt, IVORY, th=.006, wrap=True, back=False)
    b.shell(skirt(T, 1.03, .765, .213, .176, .17, -48, 26, .03, 8, .4, wave=lambda d: -.0007 * (d + 20)), 12, 7, 'cloth_ivory', W_skirt, IVORY, off=.009, th=.007)
    # sleeves: bell on the left, bound sword arm on the right
    sleeve(b, 'L', 'cloth_ivory', IVORY, 'flare', trim=('cloth_crimson', '#8c1f26')); sleeve(b, 'R', 'cloth_ivory', IVORY, 'bound')
    bracer(b, 'R', 'leather', '#4d2f24', 'gilt', GILT, ('cloth_crimson', '#8c1f26'))
    # over-vest: open front, shoulder caps, long tails
    ed = lambda v: 20 + 25 * (1 - ss(0, .55, v)); V = lambda a, c, y0=1.515, y1=1.02: T.patch(a, c, y0, y1)
    vc = lambda p: lerp(lin('#8a1f26'), lin(CRIM), ss(.45, .95, p[1]))
    b.shell(V(ed, lambda v: 360 - ed(v)), 34, 10, 'cloth_crimson', W_torso, vc, off=.013, th=.008, back=False)
    for e in (1, -1): b.strap(T, [(e * (ed(t) + 1.5), lerp(1.512, 1.03, t)) for t in np.linspace(0, 1, 7)], .020, .006, 'gilt', W_torso, GILT, off=.019, k=2)
    for m in (False, True):
        b.mir = m
        def cap(u, v):
            v *= 1 - .22 * abs(2 * u - 1) ** 3
            x, yt, r = lerp(.095, .254, v), 1.522 - .026 * v - .034 * v ** 3, lerp(.064, .086, v); f = lerp(-74, 74, u) * D
            return np.array([x - .012 * abs(math.sin(f)) * v, yt - r + r * math.cos(f) * 1.0, r * 1.02 * math.sin(f) - .004])
        W = lambda p: (lambda k: {'chest': 1 - k, 'upperArm_L' if p[0] > 0 else 'upperArm_R': k})(.7 * ss(.12, .24, abs(p[0])))
        b.shell(cap, 10, 4, 'cloth_crimson', W, CRIM, th=.008, ref=(.18, 1.42, 0))
        b.shell(lambda u, v: cap(u, .92 + .09 * v), 10, 1, 'gilt', W, GILT, off=.006, th=.005, back=False, ref=(.18, 1.42, 0))
    b.mir = False
    for t0, t1, y1, ph, n in ((19, 83, .53, .3, 9), (-80, -24, .60, 1.2, 8), (96, 264, .47, .8, 20)):
        mid = (t0 + t1) / 2; hw = (t1 - t0) / 2; S = skirt(T, 1.035, y1, .262, .238, .245, t0, t1, .05, 7, ph, wave=lambda d: -.035 * ((d - mid) / hw) ** 2)
        b.shell(S, n, 7, 'cloth_crimson', W_skirt, vc, off=.015, th=.008, col_in='#6d161c')
        b.shell(lambda u, v, S=S: S(u, .962 + .038 * v), n, 1, 'gilt', W_skirt, '#b98d38', off=.0225, th=.003, back=False)
    # sash, belt with gilt plaques, knot and tails (right front)
    ring(b, T, .980, 1.074, .023, .012, 'cloth_crimson', W_torso, '#6f161c'); ring(b, T, 1.008, 1.044, .034, .006, 'leather', W_torso, '#3b241c')
    for a in range(0, 360, 24):
        p, q = T(a * D, 1.026), T(a * D, 1.026, 1) - T(a * D, 1.026); n = unit(q); stud(b, p + n * .041, n, .030, .032, .005, 'gilt', W_torso, GILT)
        if a in (48, 72, 96, 264, 288): b.tube([p + n * .044 + (0, -.014, 0), p + n * .048 + (0, -.05, 0), p + n * .054 + (0, -.10, 0)], [(.004, .003), (.007, .003), (.009, .003)], 'gilt', W_skirt, GILT, n=6, k=2, ref=n)
    K = T(-30 * D, 1.02, .046)
    ball(b, K, (.026, .024, .018), 'cloth_crimson', 'hips', '#951f27')
    tassels(b, [K, K + (-.010, -.10, .040), K + (-.004, -.24, .062), K + (-.018, -.40, .072)], 'cloth_crimson', W_skirt, '#951f27', .060)
    tassels(b, [K, K + (-.045, -.08, .022), K + (-.062, -.19, .034), K + (-.060, -.31, .038)], 'cloth_crimson', W_skirt, '#86191f', .052)
    b.tube([K, K + (.045, .012, .012), K + (.055, -.022, .010), K + (.004, -.006, .008)], [.006, (.012, .008), (.012, .008), .005], 'cloth_crimson', 'hips', '#951f27', n=6)
    b.tube([K, K + (-.050, .014, -.012), K + (-.056, -.024, -.012), K + (-.004, -.006, .004)], [.006, (.012, .008), (.012, .008), .005], 'cloth_crimson', 'hips', '#951f27', n=6)
    # gogok on a cord
    for e in (1, -1): b.strap(T, [(e * 60, 1.505), (e * 34, 1.44), (e * 14, 1.36), (0, 1.325)], .006, .004, 'leather', W_torso, '#2a1a14', off=.018, k=3)
    g = T(0, 1.30) + (0, 0, .026)
    b.tube([g + (.002, .022, 0), g + (-.012, .010, .001), g + (-.010, -.012, .001), g + (.012, -.024, 0)], [.010, .014, .011, .003], 'jade', 'chest', JADE, n=9, k=3)
    # hair
    hc = '#231b1a'; line = lambda d: 1.679 + .001 * ss(18, 45, d) - .052 * ss(48, 78, d) - .062 * ss(88, 120, d) + .0035 * math.sin(d * .35)
    hairdo(b, h, line, hc, .013)
    for m in (False, True):
        b.mir = m
        b.tube([(.052, 1.712, .050), (.073, 1.675, .048), (.079, 1.625, .036), (.074, 1.565, .034)], [(.008, .012), (.008, .015), (.006, .011), (.001, .002)], 'hair', 'head', hc, n=6, ref=(1, 0, 0))
        for x0, x1, y1, w in ((.010, .017, 1.650, .010), (.027, .035, 1.644, .011), (.043, .052, 1.632, .010)):   # fringe, tucked under the band
            y1 += .005 * m; b.tube([h.front(x0, 1.690, .006), h.front((x0 + x1) / 2 + .002, 1.670, .009), h.front(x1, y1, .005)], [(w, .003), (w * .9, .004), (.001, .001)], 'hair', 'head', hc, n=5, k=3)
    b.mir = False
    for x, z, l, r in ((0, 0, .62, .030), (.026, .010, .54, .020), (-.026, .008, .57, .021), (.012, -.018, .50, .019), (-.014, -.016, .44, .018)):
        b.tube([(x * .3, 1.695, -.080), (x * .7, 1.690, -.122 + z), (x, 1.62, -.148 + z), (x * 1.5, 1.45, -.152 + z), (x * 1.7, 1.28, -.150 + z), (x * .9 + .01, 1.70 - l, -.142 + z)],
               [r * .7, r * .8, r, (r * 1.1, r * .9), (r * .85, r * .7), .002], 'hair', W_ribbon, lin(hc) * (1.25 if z < 0 else 1), n=6, k=2)
    b.tube([(0, 1.692, -.100), (0, 1.689, -.118), (0, 1.678, -.134)], [.027, .030, .029], 'gilt', 'head', GILT, n=10, k=2)
    # headband
    HB = lambda u, v: h.T(u * 2 * math.pi, 1.690 - .026 * v - .012 * math.sin(u * math.pi) ** 2, .0165)
    b.shell(HB, 28, 1, 'cloth_crimson', 'head', CRIM, th=.005, wrap=True, back=False)
    stud(b, h.T(0, 1.676, .022), (0, .1, 1), .026, .022, .005, 'gilt', 'head', GILT); ball(b, h.T(0, 1.676, .027), (.0065, .0065, .004), 'jade', 'head', JADE)
    ball(b, (0, 1.664, -.122), (.018, .014, .012), 'cloth_crimson', 'head', CRIM)
    tassels(b, [(.004, 1.664, -.126), (.040, 1.60, -.165), (.058, 1.44, -.178), (.050, 1.26, -.176), (.075, 1.04, -.182)], 'cloth_crimson', W_ribbon, CRIM, .044, .0028)
    tassels(b, [(-.004, 1.664, -.126), (-.036, 1.59, -.160), (-.062, 1.46, -.172), (-.056, 1.31, -.170), (-.070, 1.16, -.176)], 'cloth_crimson', W_ribbon, '#951f27', .044, .0028)
    # cap with two pheasant feathers
    R = []
    for y, rx, rz, z in pchip([(1.722, .048, .054, -.014), (1.745, .046, .053, -.017), (1.775, .034, .046, -.024), (1.800, .017, .036, -.032), (1.808, .005, .026, -.036)], 2):
        R.append([np.array([ell(t, rx, rz, rz)[0], y + .16 * -ell(t, rx, rz, rz)[1] * (y > 1.76), z + ell(t, rx, rz, rz)[1]]) for t in np.linspace(0, 2*math.pi, 20, False)])
    b.loft(R, 'cloth_crimson', 'head', '#6d161c')
    C = Surf([(1.71, .050, .056, .056, -.014), (1.75, .046, .053, .053, -.017)], 2); ring(b, C, 1.722, 1.740, .001, .005, 'gilt', 'head', GILT, 24)
    b.shell(lambda u, v: np.array([(u - .5) * .040 * (1 - .75 * v ** 2), 1.735 + .062 * v, .043 - .030 * v - .5 * abs(u - .5) * .03]), 4, 4, 'gilt', 'head', GILT, th=.004, ref=(0, 1.76, -.1))
    for m, L in ((False, .33), (True, .29)):
        b.mir = m; P = smooth([(.034, 1.745, -.012), (.060, 1.745 + L * .36, -.030), (.098, 1.745 + L * .72, -.085), (.155, 1.745 + L * .93, -.175)], 6); n = len(P) - 1
        def F(u, v):
            i = min(n - 1, int(v * n)); q = lerp(P[i], P[i + 1], v * n - i); t = unit(P[i + 1] - P[i]); x = unit(np.cross(t, (.75, 0, .66))); a = 2 * u - 1
            w = .019 * ss(0, .18, v) * (1 - ss(.72, 1.0, v) * .93) + .002; return q + x * a * w + np.array([.75, 0, .66]) * .006 * (1 - a * a)
        def fc(p):
            v = np.linalg.norm(p - P[0]) / np.linalg.norm(P[-1] - P[0]); return '#2b1a14' if v > .93 or (v * 9.5) % 1 < .28 else '#d9b27a' if v > .25 else '#a5673a'
        b.shell(F, 2, 24, 'cloth_ivory', 'head', fc, th=.0025, ref=(-3, 1.9, -3))
    b.mir = False
    sc = Build({'leather': b.mats['leather'], 'gilt': b.mats['gilt'], 'cloth_crimson': b.mats['cloth_crimson']}); scabbard(sc, None, .81, .021, 'leather', '#381a16', 'gilt', GILT)
    return b, sc

# ------------------------------------------------------------------ Baekje
INDIGO, IRON, LACQ = '#2d3241', '#70747a', '#63392a'
def baekje_mats(**kw):
    return {'skin': ('#f0e0d0', .75, 0), 'hair': ('#d8ceb8', .7, 0), 'cloth_indigo': ('#4c587a', .86, 0), 'leather': ('#8a5a42', .6, 0), 'iron': ('#a4a8ad', .5, .5), 'cloth_trim': ('#a8895c', .85, 0), **kw}
def body(k=1., d=1., belly=0.):
    return Surf([(y, rx * lerp(1, k, ss(1.53, 1.46, y)), rf * lerp(1, d, ss(1.53, 1.46, y)) + belly * bump(y, 1.10, .1), rb * lerp(1, d, ss(1.53, 1.46, y)), z) for y, rx, rf, rb, z in
        [(1.56, .054, .052, .056, -.012), (1.53, .062, .060, .066, -.012), (1.505, .098, .068, .080, -.010), (1.478, .152, .078, .090, -.006), (1.44, .180, .092, .099, -.003), (1.38, .183, .108, .106, 0),
         (1.30, .175, .115, .105, 0), (1.20, .158, .108, .097, 0), (1.10, .144, .100, .091, .002), (1.03, .142, .100, .093, .002), (.97, .150, .106, .105, 0), (.90, .160, .115, .118, 0)]])
def collar(b, T, mat, col, skin, W=W_torso, low=1.40, n=7):
    b.shell(T.patch(lambda v: -40 * (1 - v), lambda v: 40 * (1 - v), 1.55, low), 6, 6, 'skin', W, skin, off=.0045, th=.002, back=False)
    P = [(182, 1.545), (120, 1.54), (75, 1.525), (42, 1.485), (17, 1.43), (-8, 1.37), (-30, 1.29)][:n]
    b.strap(T, [(-a, y) for a, y in P], .036, .008, mat, W, col, off=.004); b.strap(T, P, .036, .008, mat, W, col, off=.010)

def soldier():
    """Swordsman: head cloth, lacquered cuirass with shoulder flaps, short skirt. Broad and square."""
    b = Build(baekje_mats()); skin = '#c08a66'; h = Head(1.06, 1.3); head(b, h, skin, '#8e5546', stubble='#4a3830', stern=.35, eye_h=.8)
    T = body(1.04, 1.06)
    for s in 'LR':
        leg(b, s, 'cloth_indigo', INDIGO, 'cloth_trim', '#6b5a44', 'leather', '#3c261c', wide=1.04, bind=.33); shoe(b, s, '#2c211b', '#17110e'); hand(b, s, skin)
        sleeve(b, s, 'cloth_indigo', INDIGO, 'bound', bulk=1.02); bracer(b, s, 'leather', '#4a2c20', 'leather', '#2c1a13', ('cloth_trim', '#7d6646'))
    b.shell(T.patch(0, 360, 1.545, 1.33), 28, 5, 'cloth_indigo', W_torso, INDIGO, th=.004, wrap=True, back=False); collar(b, T, 'cloth_trim', '#8a7452', skin, n=6)
    b.shell(skirt(T, 1.03, .66, .245, .205, .21, 0, 360, .05, 8, .4), 32, 6, 'cloth_indigo', W_skirt, lin(INDIGO) * .9, th=.007, wrap=True)
    b.shell(lambda u, v, S=skirt(T, 1.03, .66, .245, .205, .21, 0, 360, .05, 8, .4): S(u, .93 + .07 * v), 32, 1, 'cloth_trim', W_skirt, '#7d6646', off=.006, th=.003, wrap=True, back=False)
    # cuirass
    C = T.patch(0, 360, lambda u: 1.435 - .05 * bump(min(u, 1 - u), 0, .09), 1.05); lace = ('cloth_trim', '#8a7048')
    b.shell(C, 28, 4, 'leather', W_torso, '#2b1912', off=.006, th=.004, wrap=True, back=False)
    b.lamellar(C, 22, 5, 'leather', W_torso, LACQ, off=.010, lift=.008, lace=lace, wrap=True)
    for e in (1, -1): b.strap(T, [(e * 26, 1.36), (e * 38, 1.45), (e * 70, 1.505), (e * 115, 1.50), (e * 150, 1.44), (e * 158, 1.38)], .046, .010, 'leather', W_torso, '#4a2a1e', off=.010)
    for m in (False, True):   # shoulder flaps
        b.mir = m; q = 1.06 if m else 1
        P = lambda u, v: (lambda a: np.array([.182 + math.sin(a) * lerp(.072, .112, v), lerp(1.470, 1.255, v) - .030 * (1 - math.sin(a)) * (1 - v), math.cos(a) * lerp(.082, .108, v)]))(lerp(5, 175, u) * D)
        W = lambda p: (lambda k: {'chest': 1 - k, 'upperArm_L' if p[0] > 0 else 'upperArm_R': k})(lerp(.4, .7, ss(1.48, 1.36, p[1]))); r = (.182, 1.38, 0)
        b.shell(P, 10, 3, 'leather', W, '#2b1912', th=.004, ref=r); b.lamellar(P, 9, 4, 'leather', W, LACQ, lift=.008, lace=lace, ref=r)
    b.mir = False
    for t0, t1, y1 in ((-38, 38, .74), (52, 128, .72), (-128, -52, .72), (142, 218, .74)):
        S = skirt(T, 1.02, y1, .245, .215, .215, t0, t1, 0); b.shell(S, 8, 3, 'leather', W_skirt, '#2b1912', off=.008, th=.004, back=False); b.lamellar(S, 7, 3, 'leather', W_skirt, lin(LACQ) * .92, off=.013, lift=.007, lace=lace)
    ring(b, T, 1.005, 1.065, .022, .010, 'cloth_trim', W_torso, '#6e5134'); ring(b, T, 1.02, 1.048, .032, .005, 'leather', W_torso, '#2c1a13')
    n = np.array([0, 0, 1.]); stud(b, T(0, 1.034) + n * .040, n, .046, .040, .006, 'iron', 'hips', IRON)
    K = T(40 * D, 1.02, .044); ball(b, K, (.022, .022, .016), 'cloth_trim', 'hips', '#6e5134'); tassels(b, [K, K + (.015, -.09, .03), K + (.02, -.24, .045)], 'cloth_trim', W_skirt, '#6e5134', .05)
    # head cloth, knotted at the back
    hc = '#211a18'; hairdo(b, h, lambda d: 1.688 - .045 * ss(48, 78, d) - .068 * ss(88, 120, d), hc, .008)
    def CL(u, v):
        d = 360 * u; e = min(d, 360 - d); y = lerp(1.676 - .038 * ss(40, 150, e), 1.7445, v); p = h.T(d * D, y); return p + unit(p - np.array([0, 1.63, -.005])) * (.016 + .006 * math.sin(v * 3) + .0045 * math.sin(d * D * 6 + v * 7) * (1 - v ** 2))
    b.shell(CL, 28, 5, 'cloth_indigo', 'head', '#394052', th=.004, wrap=True, back=False, ref=(0, 1.62, 0)); ball(b, (0, 1.752, -.012), (.034, .020, .036), 'cloth_indigo', 'head', '#394052')
    b.shell(lambda u, v: CL(u, .02 + .20 * v), 28, 1, 'cloth_trim', 'head', '#8a6c42', off=.003, th=.005, wrap=True, back=False, ref=(0, 1.62, 0))
    ball(b, (0, 1.665, -.125), (.022, .018, .015), 'cloth_trim', 'head', '#8a6c42')
    tassels(b, [(.004, 1.664, -.128), (.032, 1.60, -.150), (.045, 1.50, -.155), (.055, 1.38, -.158)], 'cloth_trim', W_ribbon, '#8a6c42', .042, .003); tassels(b, [(-.004, 1.664, -.128), (-.032, 1.60, -.148), (-.040, 1.52, -.152), (-.054, 1.44, -.155)], 'cloth_trim', W_ribbon, '#7b5f39', .042, .003)
    sc = Build({'leather': b.mats['leather'], 'iron': b.mats['iron']}); scabbard(sc, None, .74, .021, 'leather', '#2c1a14', 'iron', IRON)
    return b, sc

def spearman():
    """Long quilted coat, pointed iron helmet, scarf. Tall and narrow."""
    b = Build(baekje_mats()); skin = '#c99772'; h = Head(.97, 1.1); head(b, h, skin, '#97604f', stern=.6, eye_h=.85)
    T = body(.97, .98); coat = '#3c4352'
    for s in 'LR':
        leg(b, s, 'cloth_indigo', '#262a35', 'leather', '#4d3527', 'cloth_trim', '#7d6646', wide=.96, bind=.33); shoe(b, s, '#2c211b', '#17110e'); hand(b, s, skin)
        sleeve(b, s, 'cloth_trim', '#6a5f52', 'bound', bulk=.94)
        b.mir = s == 'R'; q = lambda y, z, e: (.192, y, z, .066 + e, .071 + e, .073 + e)
        b.limb([(.166, 1.492, -.004, .024, .026, .028), (.174, 1.480, -.004, .044, .046, .049), (.183, 1.454, -.003, .063, .064, .067), (.189, 1.42, -.002, .072, .075, .077), q(1.34, -.001, .002), q(1.26, -.002, .004), q(1.215, -.003, .010), q(1.212, -.003, .002), q(1.25, -.002, -.006)],
               'cloth_indigo', W_sleeve(s), coat, n=16, k=2, fold=lambda th, y: 1 + .02 * ss(1.4, 1.22, y) * math.sin(5 * th + 9 * y))
        b.limb([q(1.243, -.002, .001), q(1.240, -.002, .010), q(1.214, -.003, .014), q(1.211, -.003, .004)], 'cloth_trim', W_sleeve(s), '#7d6646', n=16, k=1, fold=lambda th, y: 1 + .02 * math.sin(5 * th + 9 * y)); b.mir = False
        bracer(b, s, 'cloth_trim', '#7a684e', 'leather', '#33211a', ('leather', '#33211a'))
    b.shell(T.patch(0, 360, 1.545, .98), 28, 12, 'cloth_indigo', W_torso, coat, th=.004, wrap=True, back=False)
    def quilt(S, nv):   # puffed horizontal channels
        return lambda u, v: S(u, v) * np.array([1 + .035 * abs(math.sin(v * nv * math.pi)), 1, 1 + .045 * abs(math.sin(v * nv * math.pi))])
    b.shell(quilt(T.patch(0, 360, 1.47, 1.03), 6), 28, 18, 'cloth_indigo', W_torso, coat, off=.004, th=.004, wrap=True, back=False)
    for t0, t1, y1, ph in ((3, 88, .47, .3), (-86, -1, .47, 1.1), (93, 267, .44, .8)):
        S = skirt(T, 1.035, y1, .245, .205, .225, t0, t1, .045, 7, ph); n = int((t1 - t0) / 9)
        b.shell(S, n, 9, 'cloth_indigo', W_skirt, lambda p: lerp(lin('#2b303c'), lin(coat), ss(.45, .95, p[1])), off=.004, th=.012, col_in='#4d3a2c')
        b.shell(lambda u, v, S=S: S(u, .93 + .07 * v), n, 1, 'cloth_trim', W_skirt, '#7d6646', off=.0155, th=.003, back=False)
    b.strap(T, [(-22, 1.46), (-20, 1.35), (-14, 1.2), (-8, 1.04)], .030, .007, 'cloth_trim', W_torso, '#7d6646', off=.020)
    # breast apron of lamellae hung from straps
    A = T.patch(lambda v: -52 - 8 * v, lambda v: 52 + 8 * v, 1.40, 1.12); b.shell(A, 14, 4, 'leather', W_torso, '#2b1912', off=.018, th=.005); b.lamellar(A, 11, 4, 'iron', W_torso, '#62666e', off=.024, lift=.007, lace=('leather', '#5d3a29'))
    for e in (1, -1): b.strap(T, [(e * 40, 1.38), (e * 50, 1.455), (e * 78, 1.505), (e * 120, 1.50), (e * 160, 1.42), (e * 200, 1.28), (e * 235, 1.14)], .030, .008, 'leather', W_torso, '#4a2c20', off=.016)
    ring(b, T, .995, 1.065, .020, .010, 'cloth_trim', W_torso, '#5b4a3a'); ring(b, T, 1.015, 1.04, .030, .005, 'leather', W_torso, '#2c1a13')
    b.tube([T(100 * D, 1.0, .055), T(100 * D, .93, .075), T(100 * D, .86, .080)], [(.030, .030), (.044, .034), (.036, .026)], 'leather', 'hips', '#5a3a29', n=10, k=3, ref=(1, 0, 0))
    # scarf
    N = Surf([(1.47, .118, .100, .108, -.004), (1.50, .098, .090, .094, -.006), (1.535, .078, .080, .078, -.008), (1.55, .066, .064, .068, -.010)], 2)
    b.shell(lambda u, v: N(u * 2 * math.pi, lerp(1.548, 1.462, v) - .022 * math.cos(u * 2 * math.pi) * v, .007 * math.sin(v * 9 + 2 * math.sin(u * 2 * math.pi + 1)) + .012 * math.sin(v * math.pi)), 24, 5, 'cloth_trim', _torso, '#8d5a34', th=.006, wrap=True)
    tassels(b, [(-.055, 1.50, -.095), (-.075, 1.42, -.135), (-.080, 1.28, -.145), (-.095, 1.14, -.150)], 'cloth_trim', mix('chest', W_ribbon, .5), '#8d5a34', .066, .005)
    hc = '#211a18'; hairdo(b, h, lambda d: 1.686 - .045 * ss(48, 78, d) - .075 * ss(88, 120, d), hc, .006)
    b.tube([h.front(x, y, .001) for x, y in ((-.027, 1.565), (-.012, 1.571), (0, 1.570), (.012, 1.571), (.027, 1.565))], [.0008, .0026, .0016, .0026, .0008], 'hair', 'head', hc, n=5, k=2)
    helmet(b, '#7d8187', 'leather', '#4a2c20', top=1.885, base=1.672, rx=.090, rz=.106, plates=8); ball(b, (0, 1.893, -.013), (.012, .016, .012), 'iron', 'head', '#8d9197')
    neckguard(b, '#5f636a', 2, t0=78, y0=1.662, y1=1.565, r0=.094, r1=.118, cols=13, lace=('leather', '#5d3a29'))
    for e in (1, -1): b.tube([(e * .080, 1.655, .030), (e * .072, 1.59, .034), (e * .040, 1.525, .046), (0, 1.505, .056)], [(.003, .006)] * 4, 'leather', 'head', '#33211a', n=5, k=3, ref=(1, 0, 0))
    return b, None

def gyebaek():
    b = Build(baekje_mats(gilt=('#d8ab4a', .42, .6), cape=('#5a1c22', .85, 0))); skin = '#b98660'; h = Head(1.08, 1.7); head(b, h, skin, '#86503f', stern=.15, eye_h=.78)
    T = body(1.13, 1.18, .006); dark, plate, lace = '#292e3d', '#555b66', ('cape', '#5a1c22')
    for s in 'LR':
        leg(b, s, 'cloth_indigo', dark, 'iron', '#4a4f58', 'gilt', GILT, wide=1.10, bind=.36); shoe(b, s, '#2a201b', '#15100d'); hand(b, s, skin)
        sleeve(b, s, 'cloth_indigo', dark, 'bound', bulk=1.16)
        # splinted vambrace and greave
        b.mir = s == 'R'; bracer(b, s, 'iron', '#4a4f58', 'gilt', GILT)
        for a in range(-150, 181, 30):
            q = lambda y, r: np.array([.19 + r * math.sin(a * D), y, r * math.cos(a * D)])
        b.mir = s == 'R'
        for a in range(0, 360, 36):
            q = lambda y, r: np.array([.19 + r * math.sin(a * D), y, r * math.cos(a * D)])
            b.tube([q(1.018, .049), q(.965, .046), q(.918, .038)], [(.011, .004), (.0105, .004), (.008, .003)], 'iron', f'lowerArm_{s}', '#6a6f79', n=4, k=1, ref=(math.sin(a * D), 0, math.cos(a * D)))
        for a in range(-90, 91, 30):
            q = lambda y, r: np.array([.10 + r * math.sin(a * D), y, r * math.cos(a * D)])
            b.tube([q(.345, .062), q(.23, .057), q(.115, .047)], [(.015, .004), (.014, .004), (.010, .003)], 'iron', f'lowerLeg_{s}', '#6a6f79', n=4, k=1, ref=(math.sin(a * D), 0, math.cos(a * D)))
        b.mir = False
    b.shell(T.patch(0, 360, 1.545, 1.33), 28, 5, 'cloth_indigo', W_torso, dark, th=.004, wrap=True, back=False)
    # long robe under the armour, split front and back
    for t0, t1, ph in ((4, 176, .3), (184, 356, 1.4)):
        S = skirt(T, 1.03, .40, .285, .245, .265, t0, t1, .05, 8, ph); b.shell(S, 20, 6, 'cloth_indigo', W_skirt, lambda p: lerp(lin('#1e212b'), lin('#343a4a'), ss(.4, .9, p[1])), th=.010, col_in='#3b1519')
        b.shell(lambda u, v, S=S: S(u, .94 + .06 * v), 20, 1, 'gilt', W_skirt, '#8f6f30', off=.010, th=.003, back=False)
    # cuirass
    C = T.patch(0, 360, lambda u: 1.452 - .035 * bump(min(u, 1 - u), 0, .08), 1.05)
    b.shell(C, 28, 3, 'leather', W_torso, '#1e1512', off=.008, th=.004, wrap=True, back=False); b.lamellar(C, 24, 6, 'iron', W_torso, plate, off=.013, lift=.0085, lace=lace, wrap=True)
    for e in (1, -1):
        b.strap(T, [(e * 24, 1.38), (e * 36, 1.455), (e * 70, 1.51), (e * 115, 1.505), (e * 150, 1.45), (e * 158, 1.38)], .060, .012, 'leather', W_torso, '#2f1d17', off=.016)
        p = T(e * 27 * D, 1.40, .036); stud(b, p, p * (1, 0, 1), .034, .034, .008, 'gilt', 'chest', GILT)
    # tassets
    for t0, t1, y1 in ((-40, 40, .60), (47, 133, .57), (-133, -47, .57), (140, 220, .60)):
        S = skirt(T, 1.02, y1, .292, .255, .255, t0, t1, 0); b.shell(S, 8, 3, 'leather', W_skirt, '#1e1512', off=.012, th=.005, back=False); b.lamellar(S, 7, 4, 'iron', W_skirt, lin(plate) * .95, off=.018, lift=.008, lace=lace)
        b.shell(lambda u, v, S=S: S(u, .965 + .055 * v), 9, 1, 'gilt', W_skirt, '#a98238', off=.018, th=.014)
    # pauldrons: five flaring tiers
    for m in (False, True):
        b.mir = m; r = (.185, 1.36, 0)
        def P(u, v):
            a = lerp(-8, 188, u) * D; R = lerp(.088, .158, v ** .8); return np.array([.168 + math.sin(a) * R * 1.05, lerp(1.478, 1.225, v) - .030 * (1 - max(0, math.sin(a))) * (1 - v), math.cos(a) * R * .96 - .004])
        W = lambda p: (lambda k: {'chest': 1 - k, 'upperArm_L' if p[0] > 0 else 'upperArm_R': k})(lerp(.35, .62, ss(1.50, 1.36, p[1])))
        b.shell(P, 10, 3, 'leather', W, '#1e1512', th=.005, ref=r); b.lamellar(P, 9, 4, 'iron', W, '#5e6470', off=.006, lift=.0085, lace=lace, ref=r)
        b.shell(lambda u, v: P(u, .955 + .055 * v), 14, 1, 'gilt', W, GILT, off=.010, th=.013, ref=r)
        b.shell(lambda u, v: np.array([lerp(.10, .268, v), 1.530 - .015 * v - .050 * v ** 3 - .045 * (2 * u - 1) ** 2, (2 * u - 1) * lerp(.066, .092, v) - .004]), 8, 4, 'iron', W, '#4c525d', off=.004, th=.010, ref=r)
    b.mir = False
    # belt with beast buckle
    ring(b, T, .995, 1.075, .028, .012, 'cape', W_torso, '#4a161c'); ring(b, T, 1.012, 1.056, .040, .007, 'leather', W_torso, '#241712')
    for a in range(30, 331, 30): p = T(a * D, 1.034); n = unit(p * (1, 0, 1)); stud(b, p + n * .049, n, .034, .034, .005, 'gilt', W_torso, GILT)
    p = T(0, 1.034); n = np.array([0, 0, 1.]); stud(b, p + n * .050, n, .080, .066, .010, 'gilt', 'hips', GILT)
    for e in (1, -1): ball(b, p + (e * .018, .012, .061), (.008, .008, .006), 'gilt', 'hips', GILT, 6); b.tube([p + (e * .012, .022, .056), p + (e * .032, .036, .056), p + (e * .046, .030, .050)], [.007, .006, .002], 'gilt', 'hips', GILT, n=5, k=2)
    ball(b, p + (0, -.010, .062), (.018, .012, .010), 'gilt', 'hips', '#a98238', 8)
    # cape
    def CP(u, v):
        a = 2 * u - 1; e = v ** .8; w = lerp(.200, .44, e); f = math.sin(a * 10 + .8) * .020 + math.sin(a * 17 + 2) * .008
        return np.array([a * w, lerp(1.505, .17 + .022 * math.sin(a * 7 + 1) + .016 * math.sin(a * 15) + .03 * a * a, v) - .03 * a * a * (1 - v), -.150 - .245 * v ** .8 - .02 * math.sin(v * 3) + .085 * a * a * (1 - .5 * v) + f * ss(0, .5, v)])
    b.shell(CP, 24, 14, 'cloth_indigo', W_cape, lambda p: lerp(lin('#1a1d28'), lin('#2c3140'), ss(.2, 1.4, p[1])), th=.008, back=False, ref=(0, .8, 1))
    b.shell(CP, 24, 14, 'cape', W_cape, '#5a1c22', th=.001, back=False, ref=(0, .8, -3))
    b.shell(lambda u, v: CP(u, .972 + .028 * v), 24, 1, 'gilt', W_cape, '#8f6f30', off=.008, th=.003, back=False, ref=(0, .8, 1))
    N = Surf([(1.45, .160, .112, .140, -.014), (1.49, .135, .106, .128, -.014), (1.53, .092, .088, .100, -.012), (1.555, .070, .066, .074, -.010)], 2)
    b.shell(lambda u, v: N(u * 2 * math.pi, lerp(1.552, 1.470, v) - .014 * math.cos(u * 2 * math.pi) * v, .007 * math.sin(v * 8 + 2 * math.sin(u * 2 * math.pi + 1)) + .016 * math.sin(v * math.pi)), 24, 5, 'cape', _torso, '#5a1c22', th=.007, wrap=True)
    # hair, beard
    hc = '#2a2422'; gr = '#4b4540'; hairdo(b, h, lambda d: 1.686 - .045 * ss(48, 78, d) - .085 * ss(88, 120, d), hc, .004)
    def BD(u, v):
        d = lerp(-82, 82, u); a = abs(d) / 82; top = lerp(1.541, 1.605, ss(.18, 1, a)); q = h.pt(d * D, lerp(top, 1.512, min(1, v * 1.6))); k = max(0, v - .45) / .55; ln = .085 * (1 - a ** 1.4) + .006
        return q + np.array([-q[0] * .55 * k, -ln * k, .012 * math.sin(min(1, v * 1.6) * math.pi / 2) + .010 * k * (1 - a)]) * 1.0 + np.array([0, 0, .0022 * math.sin(d * .5) * v])
    b.shell(BD, 20, 6, 'hair', 'head', lambda p: gr if p[1] < 1.47 or abs(p[0]) < .006 else hc, off=.001, th=.006, ref=(0, 1.55, -.02))
    for e in (1, -1): b.tube([(e * .002, 1.5715, .101), (e * .014, 1.571, .099), (e * .028, 1.559, .090), (e * .036, 1.536, .084), (e * .037, 1.505, .084)], [(.004, .004), (.0065, .005), (.006, .005), (.004, .004), .001], 'hair', 'head', hc, n=6, k=3)
    # helmet
    helmet(b, '#5b616c', 'gilt', GILT, top=1.868, base=1.670, rx=.096, rz=.112, plates=12)
    for a in range(0, 360, 90):
        P = [np.array([math.sin(a * D) * .096 * k * 1.045, y, math.cos(a * D) * .112 * k * 1.045 - .010]) for y, k in ((1.69, .99), (1.749, .84), (1.809, .50), (1.848, .20))]; b.tube(P, [(.009, .004), (.008, .004), (.006, .004), (.004, .003)], 'gilt', 'head', GILT, n=6, k=2, ref=(math.sin(a * D), 0, math.cos(a * D) + .001))
    neckguard(b, plate, 3, t0=60, y0=1.660, y1=1.500, r0=.102, r1=.172, cols=15, lace=lace)
    S = lambda u, v: (lambda th: np.array([math.sin(th) * .176, 1.503 - .012 * v, math.cos(th) * .176 - .020]))(lerp(60, 300, u) * D); b.shell(S, 16, 1, 'gilt', 'head', GILT, off=.002, th=.010)
    b.limb([(0, 1.862, -.012, .010, .010, .010), (0, 1.872, -.012, .022, .022, .022), (0, 1.884, -.012, .026, .026, .026), (0, 1.892, -.012, .012, .012, .012), (0, 1.925, -.013, .009, .009, .009), (0, 1.935, -.013, .014, .014, .014), (0, 1.945, -.013, .006, .006, .006)], 'gilt', 'head', GILT, n=10, k=1)
    for i in range(11):   # horsehair plume, swings on the ribbon bones
        a = (i / 11) * 2 * math.pi; x, z = math.sin(a) * .5 + .2 * math.sin(i * 7), math.cos(a) * .5; l = .56 + .10 * math.sin(i * 5.3)
        b.tube([(0, 1.932, -.013), (x * .045, 1.985 + z * .01, -.045 - z * .02), (x * .085, 1.955, -.120 - z * .035), (x * .110, 1.80, -.185 - z * .045), (x * .125, 1.62, -.215 - z * .05), (x * .115, 1.985 - l, -.225 - z * .045)],
               [.004, .010, .014, .017, .014, .001], 'hair', chain('head', ('ribbon1', 1.80, .13), ('ribbon2', 1.52, .10)), lerp(lin('#b9ad95'), lin('#d8ceb8'), .5 + .5 * math.sin(i * 3)), n=5, k=2)
    sc = Build({'leather': b.mats['leather'], 'gilt': b.mats['gilt']}); scabbard(sc, None, .98, .027, 'leather', '#1f1512', 'gilt', GILT)
    return b, sc

# ------------------------------------------------------------------ weapons: grip at origin, blade +Y, edge +Z
STEEL = {'steel': ('#d5dade', .3, .6), 'steel_dark': ('#4b5058', .38, .6), 'gilt': ('#d8ab4a', .4, .6), 'iron': ('#7b7f85', .5, .5), 'grip': ('#7a4a38', .8, 0), 'shaft': ('#6b4a34', .7, 0), 'cord': ('#a8262b', .85, 0)}
def pick(*n): return Build({k: STEEL[k] for k in n})
def blade(b, y0, L, wd, th, mat, tipl, edge=None):
    """Straight single-edged: flat spine, ridge near it, long bevel to the edge, slanted point."""
    R = []
    for t in [*np.linspace(0, 1 - tipl, 5), *np.linspace(1 - tipl, 1, 6)[1:]]:
        k = max(0, (t - (1 - tipl)) / tipl); w = wd * (1 - .06 * t); s = -w / 2; e = lerp(w / 2, s + .001, k ** 1.7); a = (1 - .9 * k ** 3) * th / 2; m = lerp(s, e, .38); y = y0 + L * t
        R.append([np.array(p) for p in ((-a * .8, y, s), (a * .8, y, s), (a, y, m), (a * .30, y, lerp(m, e, .80)), (0, y, e), (-a * .30, y, lerp(m, e, .80)), (-a, y, m))])
    b.loft(R, mat, 'x', None)
    return y0, y0 + L
def grip(b, y0, y1, r, col, wrap, n=11):
    b.tube([(0, y0, 0), (0, (y0 + y1) / 2, 0), (0, y1, 0)], [(r * .72, r)] * 3, 'grip', 'x', col, n=12, k=3)
    for i in range(n): y = lerp(y0, y1, (i + .5) / n); b.tube([(0, y - .0045, 0), (0, y, 0), (0, y + .0045, 0)], [(r * .70, r * .98), (r * .72 + .0022, r + .0022), (r * .70, r * .98)], 'grip', 'x', wrap, n=12, k=1)
def collar_(b, y0, y1, a, c, mat, col=None): b.tube([(0, y0, 0), (0, lerp(y0, y1, .15), 0), (0, lerp(y0, y1, .85), 0), (0, y1, 0)], [(a * .85, c * .92), (a, c), (a, c), (a * .85, c * .92)], mat, 'x', col, n=14, k=1)
def torus(b, c, rz, ry, r, mat, col=None, n=24, ribs=0):
    v, f, m = [], [], 8
    for i in range(n):
        a = 2 * math.pi * i / n; q = r * (1 + ribs * (i % 2))
        for j in range(m): t = 2 * math.pi * j / m; v.append((q * .9 * math.sin(t), c[1] + (ry + q * math.cos(t)) * math.cos(a), c[2] + (rz + q * math.cos(t)) * math.sin(a)))
    for i in range(n):
        for j in range(m): f.append((i*m + j, i*m + (j+1) % m, (i+1) % n * m + (j+1) % m, (i+1) % n * m + j))
    b.add(v, f, mat, 'x', col, True)
def hwandudaedo():
    b = pick('steel', 'gilt', 'grip'); y = blade(b, .118, .78, .034, .0085, 'steel', .07); grip(b, -.095, .098, .0175, '#4a1c1a', '#7a2a26')
    collar_(b, .094, .112, .0145, .0205, 'gilt'); collar_(b, .110, .119, .0175, .0265, 'gilt'); collar_(b, .118, .150, .0068, .0195, 'gilt'); collar_(b, -.112, -.090, .0142, .0200, 'gilt')
    torus(b, (0, -.142, 0), .031, .026, .0062, 'gilt', ribs=.10)
    b.tube([(0, -.112, 0), (0, -.124, 0), (0, -.134, 0)], [.005, .0035, .004], 'gilt', 'x', n=6, k=2)
    for z, yy, r in ((0, -.150, .0085), (.0105, -.137, .0072), (-.0105, -.137, .0072)): ball(b, (0, yy, z), (.0048, r, r * .9), 'gilt', 'x', None, 8)
    return b, y
def soldier_sword():
    b = pick('steel', 'iron', 'grip'); y = blade(b, .110, .72, .033, .0085, 'steel', .06); grip(b, -.088, .092, .017, '#33231c', '#4f382b', 9)
    collar_(b, .088, .112, .0150, .0215, 'iron'); collar_(b, -.102, -.084, .0135, .0190, 'iron'); torus(b, (0, -.128, 0), .027, .023, .0058, 'iron'); return b, y
def spear():
    b = pick('steel', 'iron', 'shaft', 'cord'); L = [-.92, -.5, 0, .5, 1.04]
    b.tube([(0, y, 0) for y in L], [.0150, .0155, .0155, .0150, .0135], 'shaft', 'x', None, n=10, k=2)
    b.tube([(0, -.945, 0), (0, -.915, 0), (0, -.86, 0)], [.004, .017, .0165], 'iron', 'x', None, n=10, k=2)
    for y in np.linspace(-.09, .09, 9): b.tube([(0, y - .006, 0), (0, y, 0), (0, y + .006, 0)], [.0150, .0172, .0150], 'cord', 'x', '#3a2018', n=10, k=1)
    b.tube([(0, .98, 0), (0, 1.02, 0), (0, 1.09, 0), (0, 1.125, 0)], [.0175, .0180, .0130, .010], 'iron', 'x', None, n=10, k=2)
    R = []
    for y, w, t in pchip([(1.10, .010, .008), (1.13, .019, .0085), (1.17, .027, .008), (1.24, .023, .007), (1.31, .015, .0055), (1.36, .006, .003), (1.38, .001, .001)], 2): R.append([np.array(p) for p in ((0, y, -w), (t * .35, y, -w * .5), (t, y, 0), (t * .35, y, w * .5), (0, y, w), (-t * .35, y, w * .5), (-t, y, 0), (-t * .35, y, -w * .5))])
    b.loft(R, 'steel', 'x')
    for i in range(12): a = i / 12 * 2 * math.pi; s, c = math.sin(a), math.cos(a); b.tube([(s * .015, .985, c * .015), (s * .034, .955, c * .034), (s * .038, .90, c * .038), (s * .028, .835 + .015 * (i % 3), c * .028)], [.004, .009, .009, .001], 'cord', 'x', '#7d2a24' if i % 2 else '#661f1c', n=5, k=2)
    collar_(b, .976, .990, .020, .020, 'iron'); return b, (1.10, 1.38)
def gyebaek_sword():
    b = pick('steel_dark', 'steel', 'gilt', 'grip'); y = blade(b, .142, 1.0, .052, .0115, 'steel_dark', .075)
    R = []   # polished edge
    for t in np.linspace(0, .925, 6): w = .052 * (1 - .06 * t); s = -w / 2; e = w / 2; yy = .142 + t; m = lerp(lerp(s, e, .38), e, .72); R.append([np.array(p) for p in ((.0028, yy, m), (.0002, yy, e + .0008), (-.0028, yy, m))])
    b.loft(R, 'steel', 'x')
    grip(b, -.120, .118, .0190, '#241815', '#3b2822', 12)
    collar_(b, .112, .132, .0165, .0240, 'gilt'); collar_(b, .130, .143, .0205, .0360, 'gilt'); collar_(b, .142, .185, .0085, .0290, 'gilt'); collar_(b, -.138, -.114, .0160, .0225, 'gilt')
    torus(b, (0, -.176, 0), .040, .033, .0078, 'gilt', ribs=.16, n=28)
    for e in (1, -1):   # two dragon heads facing across a pearl
        b.tube([(0, -.140, e * .010), (0, -.150, e * .026), (0, -.170, e * .030), (0, -.186, e * .020), (0, -.184, e * .009)], [.004, .0055, .0065, .0075, .0035], 'gilt', 'x', None, n=7, k=3, ref=(1, 0, 0))
        b.tube([(.0, -.180, e * .022), (.004, -.168, e * .019), (.005, -.160, e * .013)], [.0035, .0028, .0008], 'gilt', 'x', None, n=5, k=2, ref=(1, 0, 0))
    ball(b, (0, -.168, 0), .0065, 'gilt', 'x', None, 8); return b, y

# ------------------------------------------------------------------ Blender side
def reset(): bpy.ops.wm.read_factory_settings(use_empty=True)
G2B = lambda p: (p[0], -p[2], p[1])
def material(name, spec):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name); m.use_nodes = True; n = m.node_tree.nodes['Principled BSDF']
    n.inputs['Base Color'].default_value = (*lin(spec[0]), 1); n.inputs['Roughness'].default_value = spec[1]; n.inputs['Metallic'].default_value = spec[2]; return m
def occlusion(b, tree, reach=.22):
    """Painterly vertex shade: short-range AO."""
    N = [Vector() for _ in b.v]; V = [Vector(p) for p in b.v]
    for q in b.f:
        n = (V[q[1]] - V[q[0]]).cross(V[q[2]] - V[q[0]])
        if len(q) > 3: n += (V[q[2]] - V[q[0]]).cross(V[q[3]] - V[q[0]])
        for i in q: N[i] += n
    rng = random.Random(3); dirs = []
    while len(dirs) < 28:
        d = Vector([rng.uniform(-1, 1) for _ in range(3)])
        if .1 < d.length < 1: dirs.append(d.normalized())
    out = []
    for p, n in zip(V, N):
        n.normalize(); o = p + n * .004; s = t = 0
        for d in dirs:
            c = n.dot(d); d, c = (d, c) if c > 0 else (-d, -c); t += c; r = tree.ray_cast(o, d, reach)
            if r[3] is not None: s += c * (1 - r[3] / reach)
        out.append(1 - s / max(t, 1e-6))
    return out
def make(name, b, arm=None, tree=None):
    me = bpy.data.meshes.new(name); me.from_pydata([G2B(p) for p in b.v], [], b.f); ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
    for n in b.names: me.materials.append(material(n, b.mats[n]))
    me.polygons.foreach_set('material_index', b.m); me.polygons.foreach_set('use_smooth', [True] * len(b.f)); me.set_sharp_from_angle(angle=42 * D)
    ao = occlusion(b, tree) if tree else [1] * len(b.v); at = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    for i, (c, a) in enumerate(zip(b.c, ao)):
        a = lerp(np.array([.42, .38, .46]), np.ones(3), min(1, a * 1.12)); at.data[i].color = (*np.clip(c * a, 0, 1), 1)
    me.color_attributes.active_color = at
    if arm:
        G = {}
        for i, w in enumerate(b.w):
            w = sorted(((x, n) for n, x in w.items() if x > .004), reverse=True)[:4]; k = sum(x for x, _ in w)
            for x, n in w: (G.get(n) or G.setdefault(n, ob.vertex_groups.new(name=n))).add([i], x / k, 'REPLACE')
        ob.parent = arm; ob.modifiers.new('Armature', 'ARMATURE').object = arm
    me.validate(); return ob
def armature():
    a = bpy.data.objects.new('rig', bpy.data.armatures.new('rig')); bpy.context.collection.objects.link(a); bpy.context.view_layer.objects.active = a
    bpy.ops.object.mode_set(mode='EDIT')
    for n, par, p in BONES:   # every bone points straight up: identity rest rotation in glTF
        e = a.data.edit_bones.new(n); e.head = G2B(p); e.tail = G2B((p[0], p[1] + .08, p[2])); e.roll = 0
        if par: e.parent = a.data.edit_bones[par]
    bpy.ops.object.mode_set(mode='OBJECT'); return a
def export(name):
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + '.glb'), export_format='GLB', export_yup=True, export_animations=False, export_skins=True, export_apply=False,
                              export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_active_vertex_color_when_no_material=True, export_texcoords=False, export_morph=False)
CHARS = dict(hwarang=hwarang, soldier=soldier, spearman=spearman, gyebaek=gyebaek)
WEAPONS = dict(hwandudaedo=hwandudaedo, soldier_sword=soldier_sword, spear=spear, gyebaek_sword=gyebaek_sword)
CARRY = dict(hwarang='hwandudaedo', soldier='soldier_sword', spearman='spear', gyebaek='gyebaek_sword')
def build(name):
    reset()
    if name in CHARS:
        b, sc = CHARS[name](); arm = armature(); tree = BVHTree.FromPolygons([Vector(p) for p in b.v], b.f); make(name, b, arm, tree)
        if sc: make('scabbard', sc, arm, tree)
    else:
        b, (y0, y1) = WEAPONS[name](); make(name, b)
        for n, y in (('blade_base', y0), ('blade_tip', y1)): e = bpy.data.objects.new(n, None); e.location = (0, 0, y); bpy.context.collection.objects.link(e)
    export(name)

# ------------------------------------------------------------------ verification on the exported files
def load(name):
    old = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, name + '.glb')); new = [o for o in bpy.data.objects if o not in old]
    return new
def check(name):
    reset(); new = load(name); dg = bpy.context.evaluated_depsgraph_get(); tri = 0; lo, hi = [9] * 3, [-9] * 3; mats = []; extra = []
    for o in new:
        if o.type == 'MESH' and not o.name.startswith('Icosphere'):
            o.data.calc_loop_triangles(); tri += len(o.data.loop_triangles); extra.append(f'{o.name}:{len(o.data.materials)}'); mats += [m.name for m in o.data.materials if m.name not in mats]
            for v in o.data.vertices: p = o.matrix_world @ v.co; p = (p.x, p.z, -p.y); lo = [min(a, c) for a, c in zip(lo, p)]; hi = [max(a, c) for a, c in zip(hi, p)]
        elif o.type == 'EMPTY': extra.append(f'{o.name}@{o.matrix_world.translation.z:.3f}')
    err = ''
    if name in CHARS:
        a = next(o for o in new if o.type == 'ARMATURE'); got = {x.name: x for x in a.data.bones}; assert set(got) == {n for n, _, _ in BONES}, set(got) ^ {n for n, _, _ in BONES}
        err = 'joint err %.6f' % max((a.matrix_world @ got[n].head_local - Vector(G2B(p))).length for n, _, p in BONES); assert all((got[n].parent.name if got[n].parent else None) == p for n, p, _ in BONES)
    print('CHECK', name, 'tris', tri, 'min', [round(x, 3) for x in lo], 'max', [round(x, 3) for x in hi], mats, extra, err)

R3 = lambda x=0, y=0, z=0: Quaternion((0, 1, 0), y * D) @ Quaternion((1, 0, 0), x * D) @ Quaternion((0, 0, 1), z * D)   # glTF axes
POSES = {
    'rest': {},
    'guard': {'hips': (0, -20, 0), 'spine': (6, 0, 0), 'chest': (4, 8, 0), 'head': (4, 14, 0), 'upperArm_R': (-38, 10, -12), 'lowerArm_R': (-62, 20, 0), 'upperArm_L': (-34, -30, 8), 'lowerArm_L': (-70, -20, 0), 'upperLeg_L': (-32, 0, 5), 'lowerLeg_L': (36, 0, 0), 'upperLeg_R': (18, -15, -8), 'lowerLeg_R': (22, 0, 0), 'foot_R': (-14, 0, 0), 'skirtF': (-16, 0, 0), 'skirtB': (8, 0, 0)},
    'over': {'spine': (-6, 0, 0), 'chest': (-8, 0, 0), 'upperArm_R': (-165, 12, 0), 'lowerArm_R': (-80, 0, 0), 'upperArm_L': (-160, -15, 0), 'lowerArm_L': (-90, 0, 0), 'upperLeg_L': (-20, 0, 4), 'lowerLeg_L': (25, 0, 0), 'upperLeg_R': (15, 0, -5), 'lowerLeg_R': (10, 0, 0), 'ribbon1': (12, 0, 0), 'cape1': (8, 0, 0)},
    'lunge': {'spine': (12, 0, 0), 'chest': (10, -15, 0), 'upperArm_R': (-85, 0, 0), 'lowerArm_R': (-8, 0, 0), 'upperArm_L': (30, 0, 25), 'lowerArm_L': (-120, 0, 0), 'upperLeg_L': (-88, 0, 6), 'lowerLeg_L': (88, 0, 0), 'upperLeg_R': (42, 0, -6), 'lowerLeg_R': (30, 0, 0), 'foot_R': (-35, 0, 0), 'skirtF': (-88, 0, 0), 'skirtB': (32, 0, 0), 'ribbon1': (25, 0, 0), 'cape1': (22, 0, 0)}}
DROP = {'lunge': .40, 'guard': .07}
def shoot(name, views):
    reset(); sc = bpy.context.scene; sc.render.engine = 'BLENDER_EEVEE'; sc.eevee.taa_render_samples = 24; sc.view_settings.view_transform = 'Standard'
    new = load(name); arm = next((o for o in new if o.type == 'ARMATURE'), None); wp = None
    if arm:
        wp = next(o for o in load(CARRY[name]) if o.type == 'MESH')
        for o in list(bpy.data.objects):
            if o.type == 'EMPTY' or o.name.startswith('Icosphere'): o.hide_render = True
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.36, .40, .55, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .75
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sc.collection.objects.link(sun); sun.data.energy = 3.6; sun.data.color = (1, .83, .62); sun.data.angle = .03; sun.rotation_mode = 'QUATERNION'; sun.rotation_quaternion = Vector(G2B((.75, -.62, -.25))).to_track_quat('-Z', 'Y')
    bpy.ops.mesh.primitive_plane_add(size=60); g = bpy.context.object; g.location.z = 0 if arm else -1.5; g.data.materials.append(material('ground', ('#a58a55', .95, 0)))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
    for i, (pose, dr, at, dist, fov, res) in enumerate(views):
        if arm:
            for pb in arm.pose.bones: pb.rotation_mode = 'QUATERNION'; pb.rotation_quaternion = R3(*POSES[pose].get(pb.name, (0, 0, 0))); pb.location = (0, 0, 0)
            arm.pose.bones['hips'].location = (0, -DROP.get(pose, 0), 0); bpy.context.view_layer.update()
            pb = arm.pose.bones['hand_R']; wp.rotation_mode = 'QUATERNION'; M = arm.matrix_world @ pb.matrix @ pb.bone.matrix_local.inverted(); from mathutils import Matrix
            wp.matrix_world = M @ Matrix.Translation(G2B((-.19, .80, 0))) @ Matrix.Rotation(90 * D, 4, 'X')
        cam.data.angle = fov * D; d = Vector(G2B(dr)).normalized(); cam.location = Vector(G2B(at)) + d * dist; cam.rotation_mode = 'QUATERNION'; cam.rotation_quaternion = d.to_track_quat('Z', 'Y')
        sc.render.resolution_x, sc.render.resolution_y = res; sc.render.filepath = f'{SHOTS}/_{name}_{i}.png'; bpy.ops.render.render(write_still=True)
    ims = []
    for i in range(len(views)):
        im = bpy.data.images.load(f'{SHOTS}/_{name}_{i}.png'); x, y = im.size; ims.append(np.array(im.pixels[:]).reshape(y, x, 4)); os.remove(f'{SHOTS}/_{name}_{i}.png')
    A = np.concatenate(ims, 1); o = bpy.data.images.new('sheet', A.shape[1], A.shape[0]); o.pixels = A.ravel(); o.filepath_raw = f'{SHOTS}/{name}{TAG}.png'; o.file_format = 'PNG'; o.save()
GAME = (.58, .62, .58); TAG = ''
SHEETS = {'': [('rest', GAME, (0, .92, 0), 11, 13, (520, 760)), ('rest', (.55, .12, 1), (0, .95, 0), 9, 15, (520, 760)), ('rest', (-.7, .25, -1), (0, .95, 0), 9, 15, (520, 760))],
          '_face': [('rest', (.5, .1, 1), (0, 1.60, 0), 4, 10.5, (620, 620)), ('rest', GAME, (0, 1.35, 0), 6, 11, (620, 620)), ('rest', (.4, .1, 1), (0, 1.0, 0), 6, 9, (620, 620))],
          '_pose': [('guard', GAME, (0, .9, .1), 12, 14, (520, 700)), ('over', (.55, .15, 1), (0, 1.05, 0), 9, 17, (560, 700)), ('lunge', (1, .3, .45), (0, .75, .1), 9, 16, (720, 700))]}
if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []; names = [a for a in args if a[0] != '-'] or [*CHARS, *WEAPONS]
    for n in names:
        if '--nobuild' not in args: build(n)
        if '--check' in args: check(n)
        if '--shots' in args:
            if n in CHARS:
                for TAG, v in SHEETS.items(): shoot(n, v)
            else: L = 2.6 if n == 'spear' else 1.35; TAG = ''; shoot(n, [('rest', (1, .1, .25), (0, .22 if n == 'spear' else .4, 0), 8, L * 7.6, (300, 800)), ('rest', (1, .1, .35), (0, 0 if n != 'spear' else 1.1, 0), 3, 9, (600, 800))])
