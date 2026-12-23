"""World props -> public/models/props.glb
Run: /Applications/Blender.app/Contents/MacOS/Blender -b --python tools/blender/props.py
Geometry is written in game coordinates (metres, Y up, front = +Z) and converted on output.
Every root object sits with its ground contact at the origin. The engine bakes material colours to vertices."""
import bpy, math, os, random
from mathutils import Vector as V, Matrix, noise

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/models/props.glb')
TAU = math.tau
PALETTE = {
    'bark_low': '#4a372c', 'bark_high': '#9a5636', 'bark_grey': '#6a5a4c', 'bark_grey_dk': '#4a3f38',
    'pine_core': '#24382c', 'pine_dk': '#2f4a38', 'pine_mid': '#466447', 'pine_lt': '#6f8650',
    'zel_core': '#82281a', 'zel_dk': '#a83420', 'zel_mid': '#c4491f', 'zel_lt': '#e07a2a', 'zel_gold': '#eba83e',
    'granite': '#8d877c', 'granite_dk': '#6d685f', 'granite_lt': '#a9a294', 'moss': '#6d7343', 'carve': '#3b3833',
    'wood': '#6b4a32', 'wood_dk': '#432e22', 'wood_cut': '#b58a58', 'rope': '#a98f62',
    'indigo': '#222838', 'indigo_lt': '#323c56', 'straw': '#d9c391', 'crimson': '#8e2226', 'lacquer': '#4a2a1e',
    'iron': '#3c3f45', 'iron_lt': '#6e7278', 'hide': '#dcc9a0', 'bronze': '#b98a35', 'coal': '#ff7a2a', 'fletch': '#e8dcc2',
}
MATS = {}


def mat(name):
    if name not in MATS:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        rgb = [int(PALETTE[name][i:i + 2], 16) / 255 for i in (1, 3, 5)]
        lin = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in rgb]
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*lin, 1)
        b.inputs['Roughness'].default_value = 1
        MATS[name] = m
    return MATS[name]


def ico(sub):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub, radius=1)
    o = bpy.context.object
    r = [V(v.co) for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]
    bpy.data.objects.remove(o)
    return r


class Mesh:
    def __init__(s):
        s.v, s.f, s.m, s.n = [], [], [], []   # n: per-face None (flat) or list of corner normals

    def face(s, pts, m, nrm=None):
        i = len(s.v)
        s.v += [V(p) for p in pts]
        s.f.append(tuple(range(i, i + len(pts))))
        s.m.append(m)
        s.n.append(nrm)

    def poly(s, verts, faces, m, smooth=None):
        """smooth: function(vertex) -> normal"""
        for f in faces:
            p = [verts[i] for i in f]
            s.face(p, m(sum(p, V()) / len(p), (p[1] - p[0]).cross(p[2] - p[0]).normalized()) if callable(m) else m,
                   [smooth(q) for q in p] if smooth else None)

    def tube(s, pts, radii, m, sides=6, cap=True, smooth=False):
        pts = [V(p) for p in pts]
        rings, ref = [], None
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            if ref is None:
                ref = d.orthogonal().normalized()
            ref = (ref - d * ref.dot(d)).normalized()
            b = d.cross(ref)
            r = radii[i] if isinstance(radii, (list, tuple)) else radii
            rings.append([p + (ref * math.cos(a) + b * math.sin(a)) * r for a in (TAU * k / sides for k in range(sides))])
        for i in range(len(rings) - 1):
            for k in range(sides):
                q = [rings[i][k], rings[i][(k + 1) % sides], rings[i + 1][(k + 1) % sides], rings[i + 1][k]]
                n = [(q[0] - pts[i]).normalized(), (q[1] - pts[i]).normalized(), (q[2] - pts[i + 1]).normalized(), (q[3] - pts[i + 1]).normalized()] if smooth else None
                s.face(q, m(i / (len(rings) - 1)) if callable(m) else m, n)
        if cap:
            mm = m(1) if callable(m) else m
            s.face(rings[-1], mm)
            s.face(rings[0][::-1], m(0) if callable(m) else m)

    def box(s, c, size, m, rot=None):
        c, h = V(c), V(size) / 2
        R = rot or Matrix.Identity(3)
        p = [c + R @ V((x * h.x, y * h.y, z * h.z)) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
        for f in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
            s.face([p[i] for i in f], m)

    def blob(s, c, r, m, sub=1, jit=.12, seed=0, flat_bottom=None):
        vs, fs = ICO[sub]
        c, r = V(c), V(r)
        out = []
        for v in vs:
            q = v * (1 + jit * noise.noise(v * 1.7 + V((seed * 7.3, seed, 0))) * 2)
            if flat_bottom is not None:
                q.y = max(q.y, flat_bottom)
            out.append(c + V((q.x * r.x, q.y * r.y, q.z * r.z)))
        s.poly(out, fs, m, smooth=lambda p: V(((p.x - c.x) / r.x, (p.y - c.y) / r.y + .25, (p.z - c.z) / r.z)).normalized())

    def build(s, name, parent=None):
        g2b = lambda p: (p.x, -p.z, p.y)
        me = bpy.data.meshes.new(name)
        me.from_pydata([g2b(p) for p in s.v], [], s.f)
        names = sorted(set(s.m))
        for n in names:
            me.materials.append(mat(n))
        nl = []
        for p, m, n in zip(me.polygons, s.m, s.n):
            p.material_index = names.index(m)
            p.use_smooth = True
            nl += [g2b(q) for q in n] if n else [tuple(p.normal)] * len(p.vertices)
        me.normals_split_custom_set(nl)
        o = bpy.data.objects.new(name, me)
        bpy.context.collection.objects.link(o)
        o.parent = parent
        print(f'{name:14s} {sum(len(f) - 2 for f in s.f)} tris')
        return o


def spline(pts, n):
    pts = [V(p) for p in pts]
    P = [2 * pts[0] - pts[1]] + pts + [2 * pts[-1] - pts[-2]]
    out = []
    for i in range(n + 1):
        t = i / n * (len(pts) - 1)
        k = min(int(t), len(pts) - 2)
        t -= k
        a, b, c, d = P[k:k + 4]
        out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return out


def rnd(a, b):
    return random.uniform(a, b)


def rot(x=0, y=0, z=0):
    return (Matrix.Rotation(y, 3, 'Y') @ Matrix.Rotation(x, 3, 'X') @ Matrix.Rotation(z, 3, 'Z'))


# ---------------------------------------------------------------- vegetation
def tuft(M, p, n, size, mats, blades=4, width=.3):
    """A star of brush-dab needles; shares one soft normal so the pad shades as a single volume."""
    t = n.orthogonal().normalized()
    b = n.cross(t)
    a0 = rnd(0, TAU)
    m = random.choice(mats)
    for k in range(blades):
        a = a0 + TAU * k / blades + rnd(-.35, .35)
        d = t * math.cos(a) + b * math.sin(a)
        side = n.cross(d) * size * width * .5
        tip = p + d * size * rnd(.8, 1.2) + n * size * rnd(.1, .55)
        M.face([p - side - d * size * .15, p + side - d * size * .15, tip], m, [n] * 3)


def pad(M, c, rx, rz, h, yaw, dens=23):
    """Flat-bottomed cloud of needles, the layered canopy of 소나무."""
    c = V(c)
    R = Matrix.Rotation(yaw, 3, 'Y')
    lobes = [(V((0, 0, 0)), .72)]
    n = max(3, round((rx + rz) * 2.2))
    for k in range(n):
        a = TAU * k / n + rnd(-.3, .3)
        lobes.append((R @ V((math.cos(a) * rx * .6, rnd(-.12, .1) * h, math.sin(a) * rz * .6)), rnd(.38, .52)))
    for i, (o, s) in enumerate(lobes):
        lr = V((rx * s, h * (1 if i == 0 else .72), rz * s))
        M.blob(c + o, lr * .9, 'pine_core', 1, .1, i + c.x * 3, flat_bottom=-.25)
        for _ in range(max(5, int(dens * math.pi * lr.x * lr.z))):
            a, q = rnd(0, TAU), math.sqrt(rnd(0, 1))
            y = math.sqrt(max(0, 1 - q * q))
            nrm = V((math.cos(a) * q * .8, y + .35, math.sin(a) * q * .8)).normalized()
            p = c + o + V((math.cos(a) * q * lr.x, y * lr.y, math.sin(a) * q * lr.z))
            hi = (p.y - c.y) / h
            mats = ['pine_lt', 'pine_mid', 'pine_mid'] if hi > .6 else ['pine_mid', 'pine_dk'] if hi > .25 else ['pine_dk']
            tuft(M, p, nrm, rnd(.18, .28), mats, 5, .24)


def pine(name, trunk, r0, branches, top, seed):
    random.seed(seed)
    M = Mesh()
    T = spline(trunk, 14)
    rad = [r0 * ((1 - i / 14) ** .8 * .82 + .16) * (1.45 if i == 0 else 1) for i in range(15)]
    M.tube(T, rad, lambda t: 'bark_low' if t < .3 else 'bark_high', 8, smooth=True)
    for k in range(4):   # root flare
        a = TAU * k / 4 + .5
        M.tube([T[1], V((math.cos(a) * r0 * 1.5, .1, math.sin(a) * r0 * 1.5)), V((math.cos(a) * r0 * 2.7, -.1, math.sin(a) * r0 * 2.7))], [r0 * .5, r0 * .4, .02], 'bark_low', 5, smooth=True)
    for t, az, ln, rise, size in branches:
        i = t * 14
        a = T[int(i)].lerp(T[min(int(i) + 1, 14)], i % 1)
        d = V((math.cos(az), 0, math.sin(az)))
        side = V((-d.z, 0, d.x)) * rnd(-.25, .25) * ln
        e = a + d * ln + V((0, rise, 0))
        B = spline([a, a + d * ln * .35 + V((0, rise * .1 + .12, 0)) + side, a + d * ln * .7 + V((0, rise * .8, 0)) + side * .4, e], 6)
        br = r0 * .42 * (1 - t * .45)
        M.tube(B, [br * (1 - k / 6 * .75) for k in range(7)], 'bark_high', 5, smooth=True)
        pad(M, e + V((0, .1, 0)), size * 1.2, size * rnd(.8, .98), size * .27, -az)
        if ln > 1.3:
            q = B[4] + V((-d.z, .25, d.x)) * size * .55 * random.choice((-1, 1))
            M.tube([B[3], q], [br * .4, br * .2], 'bark_high', 4, cap=False, smooth=True)
            pad(M, q, size * .62, size * .5, size * .22, -az)
    for o, s in top:
        pad(M, T[-1] + V(o), s, s * .82, s * .34, rnd(0, 3))
    M.build(name)


def zelkova():
    random.seed(11)
    M = Mesh()
    bark = lambda t: 'bark_grey_dk' if t < .25 else 'bark_grey'
    T = spline([(0, -.2, 0), (.12, .7, .05), (-.08, 1.5, .1), (.1, 2.2, 0)], 8)
    M.tube(T, [.85, .62, .52, .5, .47, .48, .5, .46, .3], bark, 10, smooth=True)
    for k in range(7):
        a = TAU * k / 7 + rnd(-.2, .2)
        d = V((math.cos(a), 0, math.sin(a)))
        ln = rnd(1.1, 1.7)
        M.tube([V((0, .75, 0)) + d * .3, d * .72 + V((0, .22, 0)), d * ln + V((0, -.12, 0))], [.26, .22, .05], 'bark_grey_dk', 6, smooth=True)
    for k in range(3):
        a = k * 2.2 + .4
        M.blob(V((math.cos(a) * .42, .8 + k * .4, math.sin(a) * .42)), (.24, .28, .24), 'bark_grey_dk', 1, .2, k)
    tips = []
    for k in range(7):
        a = TAU * k / 7 + rnd(-.25, .25)
        d = V((math.cos(a), 0, math.sin(a)))
        ln, up = rnd(2.3, 3.3), rnd(1.5, 3)
        B = spline([T[-2] + d * .1, T[-1] + d * ln * .3 + V((0, up * .45, 0)), T[-1] + d * ln * .62 + V((rnd(-.3, .3), up * .6, rnd(-.3, .3))), T[-1] + d * ln + V((0, up, 0))], 7)
        M.tube(B, [.27 * (1 - j / 7 * .82) for j in range(8)], bark, 6, smooth=True)
        tips += [(B[7], 1.25), (B[5] + V((0, .5, 0)), 1.05)]
        for j in (3, 5):
            for sgn in (-1, 1):
                e = B[j] + V((-d.z, 0, d.x)) * sgn * rnd(.8, 1.4) + d * rnd(.4, .9) + V((0, rnd(-.2, .8), 0))
                M.tube([B[j], B[j].lerp(e, .5) + V((0, .15, 0)), e], [.11, .08, .03], 'bark_grey', 4, cap=False, smooth=True)
                tips.append((e, rnd(.75, 1.1)))
        if k % 2 == 0:   # drooping outer sprays, they stay in frame when the crown does not
            e = B[7] + d * .9 + V((0, -2, 0))
            M.tube([B[6], B[7] + d * .7 + V((0, -.3, 0)), e], [.08, .06, .02], 'bark_grey', 4, cap=False, smooth=True)
            tips += [(e, .7), (B[7] + d * .8 + V((0, -.6, 0)), .8)]
    tips += [(T[-1] + V((0, 3.1, 0)), 1.6), (T[-1] + V((.9, 2.6, .5)), 1.3), (T[-1] + V((-1, 2.7, -.4)), 1.3)]
    ctr = T[-1] + V((0, .6, 0))
    for i, (c, s) in enumerate(tips):
        M.blob(c, (s * .62, s * .42, s * .62), 'zel_core', 1, .2, i)
        for _ in range(int(100 * s * s)):
            n = V((rnd(-1, 1), rnd(-.55, 1), rnd(-1, 1))).normalized()
            p = c + V((n.x * s, n.y * s * .68, n.z * s)) * rnd(.62, 1.05)
            nn = (n * .5 + (p - ctr).normalized() * .6 + V((0, .45, 0))).normalized()
            h = n.y + rnd(-.45, .45)
            mats = ['zel_lt', 'zel_gold', 'zel_mid'] if h > .55 else ['zel_mid', 'zel_mid', 'zel_lt'] if h > 0 else ['zel_dk', 'zel_mid']
            t = V((rnd(-1, 1), rnd(-.6, .3), rnd(-1, 1))).normalized()
            b = n.cross(t).normalized()
            l, w = rnd(.12, .19), rnd(.06, .095)
            M.face([p - t * l, p + b * w, p + t * l, p - b * w], random.choice(mats), [nn] * 4)
    M.build('zelkova')


# ---------------------------------------------------------------- stone
def boulder(name, size, seed, cuts=9):
    random.seed(seed)
    vs, fs = ICO[3]
    planes = [(V((rnd(-1, 1), rnd(-.3, 1), rnd(-1, 1))).normalized(), rnd(.62, .85)) for _ in range(cuts)]
    out = []
    for v in vs:
        q = v * (1 + .22 * noise.noise(v * 1.1 + V((seed, 0, 0))))
        for n, d in planes:
            q -= n * max(0, q.dot(n) - d)
        out.append(V((q.x * size[0], (q.y + .45) * size[1], q.z * size[2])))
    M = Mesh()
    M.poly(out, fs, lambda c, n: 'moss' if n.y > .8 and noise.noise(c * 1.5) > .05 else 'granite_lt' if n.y > .55 else 'granite_dk' if n.y < -.05 or noise.noise(c * 2.3) > .32 else 'granite')
    M.build(name)


def vow_stone():
    random.seed(4)
    M = Mesh()
    outline = [(-.36, -.2), (.33, -.2), (.42, .35), (.47, .9), (.43, 1.4), (.3, 1.74), (.08, 1.86), (-.17, 1.78), (-.38, 1.52), (-.46, 1.05), (-.41, .5)]
    cx, cy = 0, .85
    front = [V((x, y, .13)) for x, y in outline]
    inner = [V((cx + (x - cx) * .86, cy + (y - cy) * .92, .185)) for x, y in outline]
    back = [V((x * .95, y, -.13 + rnd(-.03, .02))) for x, y in outline]
    n = len(outline)
    M.face(inner, 'granite_lt')
    for i in range(n):
        j = (i + 1) % n
        M.face([front[i], front[j], inner[j], inner[i]], 'granite')
        M.face([back[i], back[j], front[j], front[i]], 'granite' if i % 3 else 'granite_dk')
    M.face(back[::-1], 'granite_dk')
    for c in range(5):   # five carved columns
        x = .27 - c * .135
        for r in range((12, 13, 13, 11, 8)[c]):
            y = 1.52 - r * .105 - abs(c - 2) * .03
            for _ in range(4):
                horiz = random.random() < .55
                w, h = (rnd(.045, .085), .013) if horiz else (.013, rnd(.04, .075))
                ox, oy = rnd(-.025, .025), rnd(-.032, .032)
                M.face([V((x + ox + sx * w / 2, y + oy + sy * h / 2, .188)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))], 'carve')
    for a, s in ((.4, .3), (2.3, .26), (3.6, .22), (5.4, .28)):
        M.blob((math.cos(a) * .42, .04, math.sin(a) * .3), (s, s * .55, s * .8), 'granite_dk', 1, .3, a)
    M.build('vow_stone')


def pagoda():
    M = Mesh()

    def slab(y, w, h, m, taper=1.0, lift=0.0, w2=None):
        """Square slab; `lift` raises the corners like a Baekje roof stone."""
        def ring(hw, yy, l):
            p = []
            for i in range(4):
                a, b = [(-1, 1), (1, 1), (1, -1), (-1, -1)][i], [(1, 1), (1, -1), (-1, -1), (-1, 1)][i]
                for t in (0, .22, .5, .78):
                    q = V((a[0] + (b[0] - a[0]) * t, 0, a[1] + (b[1] - a[1]) * t)) * hw
                    p.append(q + V((0, yy + l * abs(1 - 2 * t) ** 2.5, 0)))
            return p
        a, b = ring(w / 2, y, lift), ring((w2 or w * taper) / 2, y + h, lift * (.9 if not w2 else 0))
        for i in range(16):
            j = (i + 1) % 16
            M.face([a[i], a[j], b[j], b[i]], m)
        M.face(b, 'granite_lt' if not w2 else m)
        M.face(a[::-1], 'granite_dk')

    slab(-.3, 2.3, .42, 'granite_dk')
    slab(.12, 1.9, .16, 'granite')
    slab(.28, 1.6, .36, 'granite')
    slab(.64, 1.86, .12, 'granite_lt')
    y = .76
    for body, bh, roof in ((1.12, .95, 2.0), (.92, .42, 1.66), (.74, .36, 1.34)):
        slab(y, body, bh, 'granite', .96)
        for sx in (-1, 1):   # corner pillars, slightly proud
            for sz in (-1, 1):
                M.box((sx * (body / 2 - .06), y + bh / 2, sz * (body / 2 - .06)), (.15, bh, .15), 'granite_lt')
        y += bh
        slab(y, body + .22, .07, 'granite_dk')
        slab(y + .07, body + .46, .07, 'granite')
        slab(y + .14, roof, .09, 'granite_lt', 1.0, .07)
        slab(y + .23, roof * .985, .2, 'granite', w2=body * .82, lift=.07)
        y += .43
    slab(y, .42, .16, 'granite_dk')
    M.blob((0, y + .24, 0), (.24, .14, .24), 'granite', 1, 0)
    M.tube([(0, y + .3, 0), (0, y + .8, 0)], [.045, .02], 'iron', 5)
    for k in range(3):
        M.tube([(0, y + .4 + k * .12, 0), (0, y + .44 + k * .12, 0)], .12 - k * .025, 'iron', 8)
    # one fallen corner stone in front
    M.box((1.25, .1, 1.05), (.5, .22, .4), 'granite', rot(.2, .6, .12))
    M.build('pagoda')


# ---------------------------------------------------------------- war camp
def banner(name, pole, top, w, h, eye):
    """Hanging war banner. top = cloth top, eye = height of the ring emblem. `standard` is the low one the play camera can frame."""
    M = Mesh()
    M.tube([(0, -.3, 0), (0, pole, 0)], [.055, .04], 'wood_dk', 6)
    M.tube([(-w * .55, top + .03, .05), (w * .55, top + .03, .05)], .032, 'wood', 5)
    M.tube([(0, pole, 0), (0, pole + .12, 0), (0, pole + .45, 0)], [.05, .075, .004], 'iron_lt', 4)
    for k in range(9):   # horsehair tassel under the spearhead
        a = TAU * k / 9
        M.face([(math.cos(a) * .05, pole, math.sin(a) * .05), (math.cos(a + .7) * .05, pole, math.sin(a + .7) * .05), (math.cos(a + .3) * .13, pole - .3, math.sin(a + .3) * .13)], 'crimson')
    for a in (.4, 2.5, 4.6):
        M.blob((math.cos(a) * .16, .03, math.sin(a) * .16), (.16, .12, .14), 'granite_dk', 1, .2, a)
    root = M.build(name)
    C = Mesh()
    nx, ny = 10, 22

    def P(i, j):
        y = top - j / ny * h
        if j == ny:   # torn hem
            y += (.05, .34, .12, .42, .0, .22, .5, .1, .3, .02, .26)[i] * h / 3
        return V(((i / nx - .5) * w, y, .06))
    for i in range(nx):
        for j in range(ny):
            C.face([P(i, j + 1), P(i + 1, j + 1), P(i + 1, j), P(i, j)], 'crimson' if i in (0, nx - 1) or j == 0 else 'indigo_lt', [V((0, 0, 1))] * 4)
    for z in (.038, .082):   # ring emblem laid over both faces
        for r0, r1 in ((.25, .36), (0, .12)):
            for k in range(20):
                a, b = TAU * k / 20, TAU * (k + 1) / 20
                q = [V((math.cos(t) * r, eye + math.sin(t) * r, z)) for t, r in ((a, r0), (a, r1), (b, r1), (b, r0))]
                C.face(q if r0 else q[:3], 'straw', [V((0, 0, 1))] * (4 if r0 else 3))
    C.build(name + '_cloth', root)


def stake(M, x, h, lean, r, z=0):
    base, d = V((x, -.3, z)), V((rnd(-.05, .05), 1, lean)).normalized()
    M.tube([base, base + d * (h - .32)], [r, r * .92], random.choice(('wood', 'wood_dk', 'wood')), 6, cap=False)
    M.tube([base + d * (h - .32), base + d * h], [r * .92, .004], 'wood_cut', 6, cap=False)


def palisade():
    random.seed(7)
    M = Mesh()
    for k in range(12):
        stake(M, -1.6 + k * .29 + rnd(-.03, .03), rnd(2.15, 2.75), rnd(-.03, .05), rnd(.1, .135))
    for y in (.75, 1.6):
        M.tube([(-1.75, y, -.14), (1.75, y + .06, -.13)], .06, 'wood_dk', 5)
        for k in range(0, 12, 2):
            M.box((-1.6 + k * .29, y + .02, -.03), (.09, .13, .32), 'rope')
    M.build('palisade')

    random.seed(8)
    M = Mesh()   # cheval-de-frise
    M.tube([(-1.5, .62, 0), (1.5, .62, 0)], .09, 'wood_dk', 6)
    for k in range(7):
        x = -1.3 + k * .43
        for s in (-1, 1):
            a, b = V((x + s * .05, -.05, s * .62)), V((x + s * .05, 1.42, -s * .66))
            d = (b - a).normalized()
            M.tube([a, b - d * .25], .05, 'wood', 5, cap=False)
            M.tube([b - d * .25, b], [.05, .004], 'wood_cut', 5, cap=False)
    M.build('cheval')


def wheel(M, c, R, r=.55):
    c = V(c)
    P = lambda a, q, z: c + R @ V((math.cos(a) * q, math.sin(a) * q, z))
    n = 14
    for k in range(n):
        a, b = TAU * k / n, TAU * (k + 1) / n
        for q, m in (([P(a, r, .05), P(b, r, .05), P(b, r, -.05), P(a, r, -.05)][::-1], 'iron'),
                     ([P(a, r - .1, .05), P(b, r - .1, .05), P(b, r - .1, -.05), P(a, r - .1, -.05)], 'wood_dk'),
                     ([P(a, r - .1, .05), P(a, r, .05), P(b, r, .05), P(b, r - .1, .05)], 'wood'),
                     ([P(a, r - .1, -.05), P(b, r - .1, -.05), P(b, r, -.05), P(a, r, -.05)], 'wood')):
            M.face(q, m)
    for k in range(8):
        a = TAU * k / 8
        M.tube([P(a, .06, 0), P(a, r - .08, 0)], .027, 'wood', 4, cap=False)
    M.tube([c + R @ V((0, 0, -.12)), c + R @ V((0, 0, .12))], .09, 'wood_dk', 7)


def cart():
    random.seed(3)
    M = Mesh()
    R = rot(-.12, 0, -.2)
    o = V((0, .62, 0))
    for k in range(6):
        if k != 4:
            M.box(o + R @ V((0, 0, -.5 + k * .2)), (1.9 - rnd(0, .25), .05, .17), 'wood' if k % 2 else 'wood_dk', R)
    for z in (-.58, .58):
        M.box(o + R @ V((-.1, .22, z)), (1.9, .07, .05), 'wood', R)
        M.box(o + R @ V((.5, -.05, z)), (3.0, .09, .08), 'wood_dk', R)
        for x in (-.95, -.3, .4, .8):
            M.box(o + R @ V((x, .12, z)), (.06, .3, .06), 'wood_dk', R)
    M.tube([o + R @ V((-.2, -.1, -.85)), o + R @ V((-.2, -.1, .8))], .05, 'wood_dk', 6)
    wheel(M, o + R @ V((-.2, -.1, -.78)), R)
    wheel(M, (.35, .2, 1.25), rot(1.25, .4, 0))
    for p, s in (((-.45, .85, .1), .24), ((-.1, .8, -.25), .2)):   # grain sacks
        M.blob(p, (s * 1.3, s * .8, s), 'hide', 1, .12, s * 9)
    M.build('cart')


def drum():
    M = Mesh()
    c, R = V((0, 1.42, 0)), .72
    prof = [(-.5, .6), (-.47, .66), (-.22, .75), (0, .78), (.22, .75), (.47, .66), (.5, .6)]
    n = 18
    for i in range(6):
        for k in range(n):
            a, b = TAU * k / n, TAU * (k + 1) / n
            z0, r0, z1, r1 = *prof[i], *prof[i + 1]
            p = lambda t, r, z: c + V((math.cos(t) * r, math.sin(t) * r, z))
            q = [p(a, r0, z0), p(b, r0, z0), p(b, r1, z1), p(a, r1, z1)]
            M.face(q, 'hide' if i in (0, 5) else 'crimson',
                   [(V((v.x, v.y - c.y, 0)).normalized()) for v in q])
    for s in (-1, 1):
        ring = [c + V((math.cos(TAU * k / n * s) * .6, math.sin(TAU * k / n * s) * .6, .5 * s)) for k in range(n)]
        M.face(ring, 'hide')
        for k in range(n):
            a = TAU * k / n
            M.box(c + V((math.cos(a) * .665, math.sin(a) * .665, .455 * s)), (.045, .045, .05), 'bronze')
        M.face([c + V((math.cos(TAU * k / 12 * s) * .2, math.sin(TAU * k / 12 * s) * .2, .504 * s)) for k in range(12)], 'indigo')
    for x in (-.88, .88):
        M.box((x, 1.05, 0), (.13, 2.2, .15), 'lacquer')
        M.box((x, .06, 0), (.16, .16, 1.3), 'lacquer')
        for s in (-1, 1):
            M.box((x, .42, s * .32), (.08, .9, .08), 'lacquer', rot(-s * .7))
        M.tube([(x - .1, 2.18, 0), (x + .1, 2.18, 0)], .12, 'bronze', 8)
    M.box((0, 2.08, 0), (2.3, .13, .16), 'lacquer')
    M.box((0, .5, 0), (1.76, .11, .11), 'lacquer')
    for x in (-.3, .3):
        M.tube([(x, 1.95, 0), (x, 2.1, 0)], .03, 'rope', 4)
    M.build('drum')


def brazier():
    M = Mesh()
    n = 10
    prof = [(.1, .82), (.3, .88), (.42, 1.04), (.47, 1.2), (.4, 1.2), (.34, 1.08)]
    for i in range(5):
        for k in range(n):
            a, b = TAU * k / n, TAU * (k + 1) / n
            p = lambda t, q: V((math.cos(t) * q[0], q[1], math.sin(t) * q[0]))
            M.face([p(a, prof[i]), p(a, prof[i + 1]), p(b, prof[i + 1]), p(b, prof[i])], 'iron_lt' if i == 3 else 'iron')
    M.face([V((math.cos(-TAU * k / n) * .34, 1.08, math.sin(-TAU * k / n) * .34)) for k in range(n)], 'coal')
    random.seed(2)
    for k in range(7):
        a = k * 2.4
        M.box((math.cos(a) * .17, 1.13, math.sin(a) * .17), (.36, .08, .08), 'coal' if k % 3 == 0 else 'wood_dk', rot(rnd(-.3, .3), rnd(0, 3), rnd(-.3, .3)))
    for k in range(3):
        a = TAU * k / 3 + .5
        d = V((math.cos(a), 0, math.sin(a)))
        M.tube([d * .5 + V((0, -.1, 0)), d * .2 + V((0, .62, 0)), d * .44 + V((0, 1.16, 0))], .032, 'iron', 5)
    M.build('brazier')


def debris():
    M = Mesh()
    M.tube([(0, -.1, 0), (.42, 2.15, -.1)], [.024, .02], 'wood', 5)
    M.tube([(.42, 2.15, -.1), (.44, 2.27, -.105), (.49, 2.52, -.115)], [.03, .05, .003], 'iron_lt', 4)
    M.tube([(.4, 2.05, -.1), (.42, 2.16, -.1)], .034, 'crimson', 5)
    M.build('spear_stuck')

    M = Mesh()   # tall wooden shield, planted and leaning
    R, o = rot(-.32, 0, .1), V((0, .56, 0))
    for k in range(4):
        x = (k - 1.5) * .165
        top = .62 - abs(k - 1.5) * .06
        M.box(o + R @ V((x, (top - .66) / 2, -.02 * abs(k - 1.5))), (.16, .66 + top, .045), 'crimson' if k in (1, 2) else 'wood', R)
    for y in (-.3, .32):
        M.box(o + R @ V((0, y, .035)), (.64, .06, .03), 'iron', R)
    M.tube([o + R @ V((0, .02, .02)), o + R @ V((0, .02, .07)), o + R @ V((0, .02, .13))], [.15, .12, .02], 'iron_lt', 8)
    M.build('shield_stuck')

    M = Mesh()
    M.tube([(0, -.05, 0), (.2, .62, .05)], .009, 'wood_cut', 4)
    d = V((.2, .67, .05)).normalized()
    s, e = V((.2, .62, .05)) - d * .2, V((.2, .62, .05))
    for k in range(3):
        a = TAU * k / 3
        t = d.orthogonal().normalized()
        q = (t * math.cos(a) + d.cross(t) * math.sin(a)) * .04
        M.face([s, s + q + d * .04, e + q, e], 'fletch')
    M.build('arrow')


bpy.ops.wm.read_factory_settings(use_empty=True)
ICO = {k: ico(k) for k in (1, 2, 3)}

pine('pine_a', [(0, -.2, 0), (.35, .9, .1), (.15, 1.9, .35), (.75, 2.8, .3), (1.5, 3.7, 0)], .27, [
    (.42, 2.6, 1.5, .1, .95), (.58, .5, 1.7, .15, 1.05), (.68, 3.7, 1.5, .35, .85), (.8, 1.6, 1.2, .3, .85), (.86, 5.1, 1.3, .2, .85),
], [((0, .3, 0), 1.0), ((.7, .05, .4), .7)], 21)
pine('pine_b', [(0, -.2, 0), (-.25, 1.4, .1), (.2, 2.9, -.1), (-.1, 4.3, .15), (.35, 5.6, 0), (.25, 6.4, .1)], .3, [
    (.5, .2, 1.4, .1, .8), (.6, 3.3, 1.7, .1, 1.0), (.7, 5, 1.5, .3, .95), (.76, 1.4, 1.6, .25, 1.0), (.86, 2.7, 1.2, .3, .85), (.9, 6, 1.2, .2, .85),
], [((0, .3, 0), 1.05)], 22)
pine('pine_c', [(0, -.2, 0), (-.5, .7, 0), (-.2, 1.5, .2), (.7, 2.0, .1), (1.7, 2.5, -.2)], .24, [
    (.4, 2.9, 1.3, .3, .9), (.62, 1.4, 1.1, .2, .75), (.75, 5, 1.3, .3, .85), (.92, .2, 1.4, 0, .9),
], [((0, .35, 0), .95)], 23)
zelkova()
boulder('boulder_a', (1.25, .95, 1.0), 1)
boulder('boulder_b', (.8, 1.15, .7), 5)
boulder('boulder_c', (.62, .42, .5), 9)
vow_stone()
pagoda()
banner('banner', 4.5, 4.17, 1.12, 3.0, 3.25)
banner('standard', 2.6, 2.3, 1.05, 1.75, 1.42)
palisade()
cart()
drum()
brazier()
debris()

bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format='GLB', export_yup=True, export_texcoords=False,
                          export_animations=False, export_materials='EXPORT', export_apply=False)
