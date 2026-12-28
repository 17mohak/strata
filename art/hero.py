"""The product photo: Strata's name, meters and faders on one plate, shot at an angle. Used for shared links and the README.

Usage:  .venv/Scripts/python.exe hero.py [--samples=n] [--scale=percent]     Output: out/hero.png (1200x630 at 2x)
"""
import math
import sys

import bpy
from mathutils import Vector
from PIL import Image

import bake as B
from icon import bloom, brushed

ARG = lambda k, d: next((a.split("=")[1] for a in sys.argv if a.startswith(f"--{k}=")), d)
LAYERS = [B.STEM[s] for s in ("vocals", "other", "bass", "drums")]


def glow(c, strength=0.9, dim=0.5, coat=1.0):
    m = B.mat("glow", c, rough=0.3, coat=coat, emit=c, strength=strength)
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = tuple(dim * v for v in B.lin(c)[:3]) + (1,)
    return m


def plate_metal():
    """Brushed the long way, fine enough for a camera this close."""
    m = brushed("#74797f", 0.3)
    n = m.node_tree.nodes
    n["Mapping"].inputs["Scale"].default_value = (0.4, 190, 1)
    n["Bump"].inputs["Strength"].default_value, n["Bump"].inputs["Distance"].default_value = 0.42, 0.004
    return m


def name_metal(size):
    """Polished letters with a horizon in them: bright sky, a dark line at half height, light again below."""
    m = B.mat("name", "#ffffff", metal=0.92, rough=0.3)
    n, ln = m.node_tree.nodes, m.node_tree.links
    tc, sep, mr, ramp = (n.new(f"ShaderNode{k}") for k in ("TexCoord", "SeparateXYZ", "MapRange", "ValToRGB"))
    mr.inputs[1].default_value, mr.inputs[2].default_value = -size * 0.0036, size * 0.0036
    ln.new(tc.outputs["Object"], sep.inputs[0])
    ln.new(sep.outputs["Y"], mr.inputs[0])
    ln.new(mr.outputs[0], ramp.inputs[0])
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (0.62, 0.64, 0.68, 1)
    e[1].position, e[1].color = 1.0, (0.86, 0.88, 0.92, 1)
    for pos, v in ((0.44, 0.30), (0.49, 0.045), (0.52, 0.10), (0.60, 0.42)):
        e.new(pos).color = (v, v * 1.01, v * 1.05, 1)
    ln.new(ramp.outputs[0], n["Principled BSDF"].inputs["Base Color"])
    return m


def cap(x, y, colour, k=1.0):
    """The deck's own fader cap: scooped finger rest, side ridges, a painted line that glows."""
    body, dark = B.mat("cap", "#b4b8bd", metal=1.0, rough=0.24), B.mat("dark", "#141517", rough=0.42, coat=0.3)
    parts = [B.slab(58 * k, 36 * k, 4.5 * k, 2, 13 * k, dark, bevel=2 * k)]
    ys, zs, half = [], [], 16
    for i in range(193):
        q = -half + 2 * half * i / 192
        t = abs(q) / half
        z = 21 + 7.5 * t**2
        if t > 0.34:
            z += math.cos((abs(q) - 5.5) * 2 * math.pi / 2.7) - 1.0
        if t > 0.93:
            z -= 7 * ((t - 0.93) / 0.07) ** 2
        ys.append(q * k)
        zs.append(z * k)
    n, verts, faces = len(ys), [], []
    for sx in (-27, -26.4, 26.4, 27):
        verts += [(sx * k / 100, q / 100, (z - (0.8 * k if abs(sx) == 27 else 0)) / 100) for q, z in zip(ys, zs)]
    for s in range(3):
        faces += [(s * n + i, (s + 1) * n + i, (s + 1) * n + i + 1, s * n + i + 1) for i in range(n - 1)]
    base = len(verts)
    verts += [(sx * k / 100, q / 100, 0.12 * k) for sx in (-27, 27) for q in ys]
    faces += [(base + i, i, i + 1, base + i + 1) for i in range(n - 1)]
    faces += [(3 * n + i, base + n + i, base + n + i + 1, 3 * n + i + 1) for i in range(n - 1)]
    faces += [(base, base + n, 3 * n, 2 * n, n, 0), (base + n - 1, n - 1, 2 * n - 1, 3 * n - 1, 4 * n - 1, base + 2 * n - 1)]
    me = bpy.data.meshes.new("cap")
    me.from_pydata(verts, [], faces)
    me.update()
    parts.append(B.link("cap", me, body, angle=30))
    parts.append(B.slab(53 * k, 3 * k, 0.8 * k, 20 * k, 22.1 * k, glow(colour, 1.6, 0.7), bevel=0.4 * k))
    for o in parts:
        o.location = (x / 100, y / 100, 0)


def channel(x, y, colour, h=330):
    B.frame(19, h, 9.4, 4.5, -0.5, 2.4, B.mat("edge", "#c9ccd0", metal=1.0, rough=0.18), bevel=1.1, x=x)
    B.slab(10.5, h - 8, 5, 0, 0.2, B.mat("void", "#020202", rough=0.8), bevel=0.05, x=x)
    low = -h / 2 + 7
    B.slab(6.4, y - low, 3, 0.2, 1.3, glow(colour, 3.4, 0.8), bevel=0.4, x=x, y=(y + low) / 2)
    ink = B.mat("ink", "#e4e0d6", rough=0.6)
    for i in range(11):
        q = (i / 10 - 0.5) * (h - 60)
        for side in (-1, 1):
            B.slab(15 if i % 5 == 0 else 10, 1.5, 0.5, 0, 0.25, ink, bevel=0.05, x=x + side * 43, y=q)
    cap(x, y, colour, 1.28)


def meters(x, y, w, h):
    """Four rows of lights, one per layer: a stretch of song standing still."""
    B.frame(w + 16, h + 16, 15, 8, -0.5, 5, B.mat("rim", "#0b0c0d", rough=0.34, coat=0.6), bevel=2.8, x=x, y=y)
    B.frame(w + 3.4, h + 3.4, 8, 2.2, -0.5, 3.6, B.mat("lip", "#b9bdc2", metal=1.0, rough=0.2), bevel=0.8, x=x, y=y)
    B.slab(w, h, 7, 0, 0.6, B.mat("glass", "#050506", rough=0.1, coat=0.8), bevel=0.3, x=x, y=y)
    cols, rows = 24, 8
    dx, dy = (w - 12) / cols, (h - 10) / rows
    on = [glow(c, 1.5, 0.5, 0.25) for c in LAYERS]
    off = [B.mat("off", c, rough=0.55, coat=0.0, spec=0.15) for c in LAYERS]
    for m, c in zip(off, LAYERS):
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = tuple(0.03 * v + 0.004 for v in B.lin(c)[:3]) + (1,)
    # a verse, a held breath, and the drop, two lights tall for each layer
    tune = ["2212212212210121" "22122212", "1111222211110000" "22222222", "0000000011110000" "22122122", "2010201020102222" "20212021"]
    for c in range(cols):
        for r in range(rows):
            layer, high = divmod(r, 2)
            lit = int(tune[layer][c]) > (1 - high)
            B.slab(dx - 2.4, dy - 2.4, 1.6, 0.4, 3.6, (on if lit else off)[layer], bevel=1.1, dome=0.5, x=x - w / 2 + 6 + (c + 0.5) * dx, y=y + h / 2 - 5 - (r + 0.5) * dy, seg=4)


def scene():
    s = B.reset(100, 100, catcher=False, samples=int(ARG("samples", 72)))
    for o in s.collection.objects:  # an evening room: the lamps on the plate do more of the work
        if o.type == "LIGHT":
            o.data.energy *= 0.5
    s.world.node_tree.nodes["Background"].inputs[1].default_value = 0.6
    s.render.threads = 8
    s.render.film_transparent = False
    k = float(ARG("scale", 100)) / 100 * 2
    s.render.resolution_x, s.render.resolution_y = round(1200 * k), round(630 * k)
    B.slab(2600, 1700, 20, -20, 0, plate_metal(), bevel=3)
    B.text("STRATA", 122, 10, 2.8, name_metal(122), x=-222, y=66, z=12, spacing=1.02)
    meters(-222, -66, 462, 108)
    for i, (c, y) in enumerate(zip(LAYERS, (92, -22, 52, -84))):
        channel(108 + i * 106, y, c)
    for x, y in ((-486, 170), (-486, -170), (540, 170), (540, -170)):
        o = B.lathe([(17, 0), (17, 0.8), (15.4, 3.6), (12, 5.8), (0, 7)], B.spun("steel", "#a4a8ac", rough=0.3, grooves=120), n=72, x=x, y=y)
        o.name = "screw"
        d = B.slab(18.4, 4, 0.8, 4.6, 7.2, B.mat("slot", "#0a0a0b", rough=0.6), bevel=0.2)
        d.location, d.rotation_euler = (x / 100, y / 100, 0), (0, 0, math.radians(x * 0.3 + y))
    # the camera: a product shot, from the front left, close enough for the far corner to soften
    cam = s.camera
    cam.data.type, cam.data.lens = "PERSP", 48.5
    at = Vector((0.06, -0.02, 0))
    cam.location = (-1.5, -7.4, 11.6)
    cam.rotation_euler = (at - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.dof.use_dof, cam.data.dof.focus_distance, cam.data.dof.aperture_fstop = True, (Vector((-1.2, -0.3, 0.1)) - cam.location).length, 0.4
    return s


if __name__ == "__main__":
    s = scene()
    path = B.OUT / "hero.png"
    s.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    bloom(Image.open(path).convert("RGBA")).convert("RGB").save(path)
    print(path.name, flush=True)
