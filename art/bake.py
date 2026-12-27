"""Bake Strata's hardware as real 3D objects.

Every control is modelled here and path-traced in Cycles under one lighting rig: a softbox above
the device, so highlights sit on top edges and shadows fall down the screen everywhere. Parts are
rendered straight down on a transparent shadow-catcher, so the browser can place them on the
brushed faceplate and they still cast a shadow.

Moving parts are baked as frames rather than rotated as pictures. A knurled ring with 60 ridges
looks identical every 6 degrees, so 12 frames across 6 degrees give correct lighting at any angle.

Usage:  .venv/Scripts/python.exe bake.py [name ...]     (no names = everything)
1 Blender unit = 100 design units (u). Output goes to frontend/public/hw/*.webp.
"""
import math
import sys
import time
from pathlib import Path

import bpy
from mathutils import Vector
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
PUBLIC = HERE.parent / "frontend" / "public" / "hw"
PX = 2.5  # rendered pixels per design unit
SAMPLES = 96

STEM = {"vocals": "#e9e4d6", "other": "#35d49a", "bass": "#ffc21c", "drums": "#ff5a1f"}
AMBER, RED = "#ff8a1f", "#ff3b30"


# ---------------------------------------------------------------- scene

def lin(hexcol):
    v = [int(hexcol[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in v) + (1.0,)


def reset(w, h, catcher=True, samples=SAMPLES):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = samples
    s.cycles.use_denoising = True
    s.cycles.max_bounces = 6
    s.cycles.caustics_reflective = s.cycles.caustics_refractive = False
    s.render.film_transparent = True
    s.render.threads_mode = "FIXED"
    s.render.threads = 12
    s.view_settings.view_transform = "Khronos PBR Neutral"  # keeps the stem colours saturated when lit
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.render.resolution_x, s.render.resolution_y = round(w * PX), round(h * PX)
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    cam.ortho_scale = max(w, h) / 100
    ob = bpy.data.objects.new("cam", cam)
    ob.location = (0, 0, 10)
    s.collection.objects.link(ob)
    s.camera = ob
    rig(s)
    if catcher:
        p = plane(40, 40)
        p.is_shadow_catcher = True
    return s


def rig(s):
    """Softbox overhead (up-screen), dim fill from below, and a world that metal can reflect."""
    def area(loc, size, power, target=(0, 0, 0), shape="RECTANGLE", col=(1, 1, 1)):
        l = bpy.data.lights.new("l", "AREA")
        l.shape, l.size, l.size_y, l.energy, l.color = shape, size[0], size[1], power, col
        o = bpy.data.objects.new("l", l)
        o.location = loc
        o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        s.collection.objects.link(o)

    area((0, 7, 9), (9, 3), 900, col=(1, 0.975, 0.94))
    area((-6, 2, 7), (2, 5), 120, col=(0.9, 0.95, 1))
    area((0, -9, 5), (10, 1.2), 60, col=(1, 0.9, 0.8))
    w = bpy.data.worlds.new("w")
    s.world = w
    w.use_nodes = True
    n, ln = w.node_tree.nodes, w.node_tree.links
    tc, sep, ramp = n.new("ShaderNodeTexCoord"), n.new("ShaderNodeSeparateXYZ"), n.new("ShaderNodeValToRGB")
    mapr = n.new("ShaderNodeMapRange")
    mapr.inputs[1].default_value, mapr.inputs[2].default_value = -1, 1
    ln.new(tc.outputs["Generated"], sep.inputs[0])
    ln.new(sep.outputs["Y"], mapr.inputs[0])
    ln.new(mapr.outputs[0], ramp.inputs[0])
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (0.012, 0.011, 0.012, 1)
    e[1].position, e[1].color = 1.0, (0.75, 0.76, 0.8, 1)
    # The hard step at 0.533 is a glass-edged light panel overhead. Crowned plastic picks it up as
    # the crisp half-and-half gloss of that era; flat faces (0.5) sit just below it.
    for pos, v in ((0.44, 0.03), (0.5, 0.1), (0.531, 0.12), (0.536, 0.95), (0.64, 0.5), (0.76, 0.14)):
        el = e.new(pos)
        el.color = (v, v, v * 1.03, 1)
    bg = n["Background"]
    ln.new(ramp.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 0.9


def fade_edges(im, border=10):
    """Soft shadows run past the frame; ease them to nothing so no sprite shows a hard edge."""
    import numpy as np

    a = np.asarray(im).astype("f4")
    h, w = a.shape[:2]
    n = border * PX
    ramp = lambda k: np.clip(np.minimum(np.arange(k) + 0.5, k - np.arange(k) - 0.5) / n, 0, 1)
    f = np.outer(ramp(h), ramp(w))
    a[..., 3] *= f * f * (3 - 2 * f)
    return Image.fromarray(a.astype("u1"), "RGBA")


def render(name, border=10):
    OUT.mkdir(exist_ok=True)
    PUBLIC.mkdir(parents=True, exist_ok=True)
    s = bpy.context.scene
    s.render.filepath = str(OUT / f"{name}.png")
    t = time.time()
    bpy.ops.render.render(write_still=True)
    im = fade_edges(Image.open(OUT / f"{name}.png"), border)
    im.save(OUT / f"{name}.png")
    im.save(PUBLIC / f"{name}.webp", quality=90, method=6, alpha_quality=95)
    print(f"{name:18s} {im.size} {time.time() - t:.1f}s {(PUBLIC / f'{name}.webp').stat().st_size // 1024}KB", flush=True)
    return im


# ---------------------------------------------------------------- materials

def mat(name, color="#808080", metal=0.0, rough=0.5, coat=0.0, emit=None, strength=0.0, aniso=0.0, sss=0.0, spec=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(color)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.05
    b.inputs["Coat IOR"].default_value = 1.9
    b.inputs["Specular IOR Level"].default_value = spec
    b.inputs["Anisotropic"].default_value = aniso
    if sss:
        b.inputs["Subsurface Weight"].default_value = sss
        b.inputs["Subsurface Radius"].default_value = (0.1, 0.05, 0.03)
    if emit:
        b.inputs["Emission Color"].default_value = lin(emit)
        b.inputs["Emission Strength"].default_value = strength
    return m


def spun(name, color="#b9bcc0", rough=0.24, grooves=70.0, depth=0.004, radial=True):
    """Lathe-turned metal: concentric micro-grooves plus an anisotropic highlight, which is what
    makes the bright wedges on a real platter stay still while it turns."""
    m = mat(name, color, metal=1.0, rough=rough, aniso=0.85)
    n, ln = m.node_tree.nodes, m.node_tree.links
    b = n["Principled BSDF"]
    if radial:
        tan = n.new("ShaderNodeTangent")
        tan.direction_type, tan.axis = "RADIAL", "Z"
        ln.new(tan.outputs[0], b.inputs["Tangent"])
    geo, sep = n.new("ShaderNodeTexCoord"), n.new("ShaderNodeVectorMath")
    sep.operation = "LENGTH"
    ln.new(geo.outputs["Object"], sep.inputs[0])
    noise = n.new("ShaderNodeTexNoise")
    noise.noise_dimensions = "1D"
    noise.inputs["Scale"].default_value = grooves
    noise.inputs["Detail"].default_value = 6
    ln.new(sep.outputs["Value"], noise.inputs["W"])
    bump = n.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.35
    bump.inputs["Distance"].default_value = depth
    ln.new(noise.outputs[0], bump.inputs["Height"])
    ln.new(bump.outputs[0], b.inputs["Normal"])
    ramp = n.new("ShaderNodeMapRange")
    ramp.inputs[3].default_value, ramp.inputs[4].default_value = rough * 0.7, rough * 1.4
    ln.new(noise.outputs[0], ramp.inputs[0])
    ln.new(ramp.outputs[0], b.inputs["Roughness"])
    return m


def grain(m, scale=60, strength=0.15, dist=0.003):
    n, ln = m.node_tree.nodes, m.node_tree.links
    tc, tex, bump = n.new("ShaderNodeTexCoord"), n.new("ShaderNodeTexNoise"), n.new("ShaderNodeBump")
    tex.inputs["Scale"].default_value, tex.inputs["Detail"].default_value = scale, 4
    bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = strength, dist
    ln.new(tc.outputs["Object"], tex.inputs["Vector"])
    ln.new(tex.outputs[0], bump.inputs["Height"])
    ln.new(bump.outputs[0], n["Principled BSDF"].inputs["Normal"])
    return m


# ---------------------------------------------------------------- geometry (all sizes in u)

def link(name, me, m=None, smooth=True, angle=35):
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if m:
        me.materials.append(m)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.shade_auto_smooth(angle=math.radians(angle))
        o.select_set(False)
    return o


def plane(w, h, z=0.0, m=None):
    me = bpy.data.meshes.new("plane")
    a, b = w / 2, h / 2
    me.from_pydata([(-a, -b, z), (a, -b, z), (a, b, z), (-a, b, z)], [], [(0, 1, 2, 3)])
    return link("plane", me, m, smooth=False)


def rounded(w, h, r, seg=10, side=14):
    """Outline of a rounded rectangle. Straight edges are subdivided so crowns stay smooth."""
    r = min(r, w / 2 - 1e-4, h / 2 - 1e-4)
    corners = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        corners.append([(cx + r * math.cos(math.radians(a0 + 90 * i / seg)), cy + r * math.sin(math.radians(a0 + 90 * i / seg))) for i in range(seg + 1)])
    pts = []
    for k, arc in enumerate(corners):
        pts += arc
        (x0, y0), (x1, y1) = arc[-1], corners[(k + 1) % 4][0]
        pts += [(x0 + (x1 - x0) * i / side, y0 + (y1 - y0) * i / side) for i in range(1, side)]
    return pts


def circle(r, n=160):
    return [(r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def loft(rings, m, cap_top=True, cap_bottom=False, name="loft", x=0, y=0, angle=35, extra=()):
    """Skin a stack of outlines: rings = [(points, z), ...], all with the same point count. Units: u."""
    n = len(rings[0][0])
    verts = [((px + x) / 100, (py + y) / 100, z / 100) for pts, z in rings for px, py in pts]
    verts += [((px + x) / 100, (py + y) / 100, pz / 100) for ring in extra for px, py, pz in ring]
    count = len(rings) + len(extra)
    faces = []
    for k in range(count - 1):
        for i in range(n):
            j = (i + 1) % n
            faces.append((k * n + i, k * n + j, (k + 1) * n + j, (k + 1) * n + i))
    if cap_top:
        faces.append(tuple((count - 1) * n + i for i in range(n)))
    if cap_bottom:
        faces.append(tuple(reversed(range(n))))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    return link(name, me, m, angle=angle)


def slab(w, h, r, z0, z1, m, bevel=2.0, dome=0.0, steps=7, x=0, y=0, seg=10):
    """Rounded box with a quarter-round top edge and an optional crowned top."""
    rings = [(rounded(w, h, r, seg), z0)]
    for i in range(steps + 1):
        a = math.pi / 2 * i / steps
        inset = bevel * (1 - math.cos(a))
        rings.append((rounded(w - 2 * inset, h - 2 * inset, max(0.6, r - inset), seg), z1 - bevel + bevel * math.sin(a)))
    if dome:  # a pillow, not a hip roof: height is a smooth product of two parabolas
        w1, h1 = w - 2 * bevel, h - 2 * bevel
        rim = rounded(w1, h1, max(0.6, r - bevel), seg)
        verts3 = []
        for i in range(1, 25):
            k = 1 - i / 24.2
            verts3.append([(px * k, py * k, z1 + dome * (1 - (2 * px * k / w1) ** 2) * (1 - (2 * py * k / h1) ** 2)) for px, py in rim])
        return loft(rings, m, x=x, y=y, extra=verts3)
    return loft(rings, m, x=x, y=y)


def frame(w, h, r, wall, z0, z1, m, bevel=1.5, inner_bevel=None, x=0, y=0, inner_floor=None):
    """Rounded rectangular ring (bezel). The inside wall drops to inner_floor."""
    ib = bevel if inner_bevel is None else inner_bevel
    rings = [(rounded(w, h, r), z0)]
    for i in range(6):
        a = math.pi / 2 * i / 5
        d = bevel * (1 - math.cos(a))
        rings.append((rounded(w - 2 * d, h - 2 * d, r - d), z1 - bevel + bevel * math.sin(a)))
    iw, ih, ir = w - 2 * wall, h - 2 * wall, max(1, r - wall)
    for i in range(6):
        a = math.pi / 2 * i / 5
        d = ib * (1 - math.sin(a))
        rings.append((rounded(iw + 2 * d, ih + 2 * d, ir + d), z1 - ib + ib * math.cos(a)))
    rings.append((rounded(iw, ih, ir), z0 if inner_floor is None else inner_floor))
    return loft(rings, m, cap_top=False, x=x, y=y)


def lathe(profile, m, n=160, name="lathe", x=0, y=0):
    """profile = [(radius, z), ...] from the outside bottom to the centre."""
    return loft([(circle(max(r, 0.01), n), z) for r, z in profile], m, name=name, x=x, y=y)


def text(body, size, extrude, bevel, m, x=0, y=0, z=0, font="Archivo-ExpandedBlack.ttf", spacing=1.0):
    cu = bpy.data.curves.new("text", "FONT")
    cu.body, cu.size, cu.extrude, cu.bevel_depth, cu.bevel_resolution = body, size / 100, extrude / 100, bevel / 100, 3
    cu.align_x, cu.align_y, cu.space_character = "CENTER", "CENTER", spacing
    cu.font = bpy.data.fonts.load(str(HERE / "fonts" / font))
    o = bpy.data.objects.new("text", cu)
    o.location = (x / 100, y / 100, z / 100)
    cu.materials.append(m)
    bpy.context.scene.collection.objects.link(o)
    return o


# ---------------------------------------------------------------- parts

def jog():
    """248u platter. Knurled skirt + spun face + black glass eye (the app draws live data there)."""
    size, ridges, frames = 310, 60, 12
    n = ridges * 12
    for f in range(frames):
        reset(size, size, samples=80)
        collar = grain(mat("collar", "#0c0d0e", rough=0.45), 90)
        lathe([(132, 0), (132, 3), (130.5, 4.5), (126, 4.5), (124.5, 3), (124.5, 0)], collar)
        phase = math.radians(360 / ridges * f / frames)

        def scallop(r, amp):
            pts = []
            for i in range(n):
                a = 2 * math.pi * i / n
                c = 0.5 + 0.5 * math.cos(ridges * (a - phase))
                rr = r - amp * (1 - c) ** 1.6
                pts.append((rr * math.cos(a), rr * math.sin(a)))
            return pts

        skirt = mat("skirt", "#8d9196", metal=1.0, rough=0.28)
        loft([(scallop(123, 0), 0), (scallop(123, 5.5), 6), (scallop(122.4, 5.5), 17), (scallop(120.5, 5), 20.5),
              (scallop(117, 3.5), 22.5), (scallop(112.5, 0), 23)], skirt, cap_top=False, angle=50)
        dark = mat("groove", "#17181a", metal=1.0, rough=0.35)
        lathe([(112.5, 23), (111.5, 21), (108.5, 21), (107.5, 23.2)], dark)
        lathe([(107.8, 20), (107.5, 23.4), (106.6, 24), (60, 23.2), (55.5, 23), (54.5, 22)], spun("face"))
        chrome = mat("chrome", "#e4e6e8", metal=1.0, rough=0.09)
        lathe([(55.4, 20), (55, 25), (53.6, 26.2), (51.8, 26), (50.6, 24.5), (50.4, 21)], chrome)
        glass = mat("eye", "#030303", rough=0.05, coat=1.0)
        lathe([(50.5, 21), (50.4, 21.6), (25, 22.6), (0, 23)], glass)
        render(f"jog_{f:02d}")


def jog_strip():
    ims = [Image.open(OUT / f"jog_{f:02d}.png") for f in range(12)]
    w, h = ims[0].size
    sheet = Image.new("RGBA", (w * 4, h * 3))
    for i, im in enumerate(ims):
        sheet.paste(im, ((i % 4) * w, (i // 4) * h))
        (PUBLIC / f"jog_{i:02d}.webp").unlink(missing_ok=True)
    sheet.save(PUBLIC / "jog.webp", quality=86, method=6, alpha_quality=90)
    print("jog.webp", sheet.size, (PUBLIC / "jog.webp").stat().st_size // 1024, "KB")


def knob():
    """64u master knob: 36 flutes, spun cap. The pointer is drawn by the app."""
    reset(116, 116)
    n, fl = 36 * 10, 36

    def flute(r, amp):
        return [((r - amp * (0.5 + 0.5 * math.cos(fl * a)) ** 1.5) * math.cos(a), (r - amp * (0.5 + 0.5 * math.cos(fl * a)) ** 1.5) * math.sin(a))
                for a in (2 * math.pi * i / n for i in range(n))]

    lathe([(37, 0), (37, 1.6), (36, 2.4), (33, 2.4)], mat("base", "#0d0e0f", rough=0.4))
    loft([(flute(32, 0), 0), (flute(32, 1.8), 4), (flute(30.5, 1.8), 24), (flute(29, 1.2), 27), (flute(27, 0), 28)],
         mat("body", "#232528", rough=0.33, coat=0.5), cap_top=False, angle=60)
    lathe([(27, 28), (26, 28.8), (25, 28.4), (0, 27.6)], spun("cap", "#c3c6ca", rough=0.22, grooves=90))
    render("knob")


def fader():
    """58x34u machined fader cap: scooped finger rest, side ridges, a slot for the painted line."""
    for name, col in {**STEM, "amber": AMBER}.items():
        reset(86, 66)
        body = mat("cap", "#a9adb2", metal=1.0, rough=0.3)
        dark = mat("dark", "#141517", rough=0.42, coat=0.3)
        slab(58, 36, 4.5, 2, 13, dark, bevel=2)
        # cross-section along y: ridges either side of a concave valley
        ys, zs = [], []
        half = 16
        for i in range(97):
            y = -half + 2 * half * i / 96
            t = abs(y) / half
            z = 21 + 7.5 * t**2
            if t > 0.34:
                z += 1.0 * math.cos((abs(y) - 5.5) * 2 * math.pi / 2.7) - 1.0
            if t > 0.93:
                z -= 7 * ((t - 0.93) / 0.07) ** 2
            ys.append(y)
            zs.append(z)
        verts, faces = [], []
        for sx in (-27, -26.4, 26.4, 27):
            drop = 0.8 if abs(sx) == 27 else 0
            verts += [(sx / 100, y / 100, (z - drop) / 100) for y, z in zip(ys, zs)]
        k = len(ys)
        for s in range(3):
            faces += [(s * k + i, (s + 1) * k + i, (s + 1) * k + i + 1, s * k + i + 1) for i in range(k - 1)]
        base = len(verts)
        verts += [(sx / 100, y / 100, 0.12) for sx in (-27, 27) for y in ys]
        faces += [(base + i, i, i + 1, base + i + 1) for i in range(k - 1)]
        faces += [(3 * k + i, base + k + i, base + k + i + 1, 3 * k + i + 1) for i in range(k - 1)]
        faces += [(base, base + k, 3 * k, 2 * k, k, 0), (base + k - 1, k - 1, 2 * k - 1, 3 * k - 1, 4 * k - 1, base + 2 * k - 1)]
        me = bpy.data.meshes.new("cap")
        me.from_pydata(verts, [], faces)
        me.update()
        link("cap", me, body, angle=30)
        slab(53, 2.6, 0.8, 20, 21.9, mat("line", col, rough=0.35, emit=col, strength=0.55), bevel=0.4)
        render(f"fader_{name}")


def key(name, w, h, r=7, lit=None, down=False, dark="#34373c", glow=0.8, margin=16, ring=True):
    """Glossy rubber key in a black well. Lit keys are translucent and light their own well."""
    reset(w + 2 * margin, h + 2 * margin)
    well = mat("well", "#060607", rough=0.5)
    if ring:
        frame(w + 9, h + 9, r + 4, 3.4, 0, 2.2, mat("ring", "#3a3d41", metal=1.0, rough=0.35), bevel=1.2)
    slab(w + 3, h + 3, r + 1.5, 0, 0.5, well, bevel=0.2)
    top = 4.5 if down else 12
    if lit:
        body = mat("lit", lit, rough=0.3, coat=1.0, emit=lit, strength=glow)
        nt = body.node_tree
        b = nt.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = tuple(0.42 * c for c in lin(lit)[:3]) + (1,)
        # brighter in the middle, like one lamp under a diffuser
        tc, vm, mr = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeVectorMath"), nt.nodes.new("ShaderNodeMapRange")
        vm.operation = "LENGTH"
        nt.links.new(tc.outputs["Object"], vm.inputs[0])
        nt.links.new(vm.outputs["Value"], mr.inputs[0])
        mr.inputs[2].default_value = max(w, h) / 200 * 1.15
        mr.inputs[3].default_value, mr.inputs[4].default_value = glow * (0.85 if down else 1.1), glow * 0.3
        nt.links.new(mr.outputs[0], b.inputs["Emission Strength"])
    else:
        body = mat("rubber", dark, rough=0.42, coat=1.0)
    slab(w, h, r, 0.2, top, body, bevel=3.6, dome=min(w, h) * 0.075)
    render(name)


def keys():
    for s, c in {**STEM, "red": RED, "amber": AMBER}.items():
        key(f"key_s_{s}_up", 40, 30, 6, lit=c, margin=14)
        key(f"key_s_{s}_dn", 40, 30, 6, lit=c, down=True, margin=14)
    key("key_s_off_up", 40, 30, 6, margin=14)
    key("key_s_off_dn", 40, 30, 6, down=True, margin=14)


def pads():
    for st, d in (("up", False), ("dn", True)):
        key(f"pad_off_{st}", 92, 64, 9, down=d, margin=16)
        key(f"pad_amber_{st}", 92, 64, 9, lit=AMBER, down=d, margin=16)
        key(f"pad_dim_{st}", 92, 64, 9, lit="#5a3413", down=d, margin=16, glow=0.25)


def transport():
    for st, d in (("up", False), ("dn", True)):
        key(f"tr_off_{st}", 76, 50, 9, down=d)
        key(f"tr_green_{st}", 76, 50, 9, lit="#5fe07a", down=d, glow=0.6)
        key(f"tr_amber_{st}", 76, 50, 9, lit=AMBER, down=d)
        key(f"split_off_{st}", 168, 58, 12, down=d, margin=22)
        key(f"split_lit_{st}", 168, 58, 12, lit=AMBER, down=d, margin=22, glow=1.0)


def toggle():
    """Bat-handle switch, five frames of travel from left to right."""
    for f in range(5):
        reset(116, 84)
        nut = mat("nut", "#9da1a6", metal=1.0, rough=0.25)
        hexa = [(17 * math.cos(math.pi / 3 * i), 17 * math.sin(math.pi / 3 * i)) for i in range(6)]
        loft([(hexa, 0), (hexa, 4.2), ([(x * 0.94, y * 0.94) for x, y in hexa], 5)], nut, angle=20)
        lathe([(12.5, 5), (12.5, 8), (11.5, 9), (8, 9), (7, 6)], nut)
        tilt = math.radians(-30 + 15 * f)
        bat = lathe([(4.2, 0), (4.4, 10), (5.6, 26), (7.4, 38), (7.6, 43), (6.4, 47), (3.6, 49), (0, 49.6)],
                    mat("bat", "#dadde0", metal=1.0, rough=0.12), n=64)
        bat.rotation_euler = (math.radians(-6), tilt, 0)
        bat.location = (0, 0, 0.03)
        render(f"toggle_{f}")


def rocker():
    """Small two-position slide switch (click sounds, WHY IT HITS)."""
    for name, x in (("off", -9), ("on", 9)):
        reset(64, 40)
        frame(46, 24, 5, 3, 0, 2.4, mat("ring", "#3a3d41", metal=1.0, rough=0.35), bevel=1.1)
        slab(41, 19, 3, 0, 0.4, mat("well", "#050505", rough=0.5), bevel=0.2)
        slab(18, 16, 3, 0.3, 8, mat("nub", "#b7bbc0", metal=1.0, rough=0.25), bevel=1.4, x=x)
        for i in (-4, 0, 4):
            slab(1.3, 11, 0.5, 7.4, 8.8, mat("rib", "#6d7176", metal=1.0, rough=0.3), bevel=0.3, x=x + i)
        render(f"slide_{name}")


def screws():
    for i, rot in enumerate((17, 63, 118)):
        reset(24, 24)
        steel = spun("steel", "#a4a8ac", rough=0.3, grooves=120)
        lathe([(8.6, 0), (8.6, 0.4), (7.8, 1.8), (6, 2.9), (0, 3.5)], steel, n=72)
        slot = mat("slot", "#0a0a0b", rough=0.6)
        for k in (0, 90):
            o = slab(9.2, 2, 0.4, 2.2, 3.62, slot, bevel=0.1)
            o.rotation_euler = (0, 0, math.radians(rot + k))
        render(f"screw_{i}")


def badge():
    """Raised, polished nameplate letters."""
    reset(236, 56)
    text("STRATA", 40, 2.6, 0.7, mat("chrome", "#e9ebed", metal=0.75, rough=0.3), z=1.8, spacing=1.06)
    render("badge")


def bezels():
    """Nine-slice frames. Rendered at 240u with a transparent middle; the app stretches the edges."""
    reset(240, 240)
    frame(236, 236, 20, 9, 0, 6, mat("rim", "#0b0c0d", rough=0.34, coat=0.6), bevel=3.2, inner_bevel=2.4)
    frame(219, 219, 11.5, 2.2, 0, 3.2, mat("lip", "#6c7075", metal=1.0, rough=0.25), bevel=0.9)
    render("bezel_screen")
    reset(120, 120)
    frame(116, 116, 9, 4, 0, 3.4, mat("rim", "#0c0d0e", rough=0.36, coat=0.5), bevel=1.7)
    render("bezel_lcd")
    reset(60, 60)
    frame(56, 56, 5, 2.6, 0, 2.2, mat("rim", "#0c0d0e", rough=0.4, coat=0.3), bevel=1.1)
    render("bezel_vu")
    reset(240, 240)
    slab(226, 226, 11, 0, 5, mat("plate", "#55585d", metal=1.0, rough=0.36), bevel=2.0)
    render("plate")
    reset(320, 320)
    slab(272, 272, 22, 0, 26, mat("body", "#3b3e43", metal=1.0, rough=0.34), bevel=6)
    render("chassis")


def slot():
    """Fader slot: rolled edge around a black channel."""
    reset(32, 180)
    frame(16, 164, 7.5, 4, 0, 1.6, mat("edge", "#5d6166", metal=1.0, rough=0.3), bevel=0.8)
    slab(9, 157, 4, 0, 0.2, mat("void", "#020202", rough=0.8), bevel=0.05)
    render("slot")


def handle():
    """Drawer pull."""
    reset(280, 44)
    slab(232, 16, 8, 0, 15, spun("bar", "#a3a7ab", rough=0.26, grooves=40, radial=False), bevel=6.5)
    for x in (-104, 104):
        slab(18, 24, 5, 0, 8, mat("foot", "#2a2c2f", metal=1.0, rough=0.3), bevel=2, x=x)
    render("handle")


def stitches():
    """One saddle stitch, sunk at both ends, for each direction the light can meet it."""
    for name, rot in (("stitch_h", 0), ("stitch_v", 90)):
        w, h = (22, 14) if rot == 0 else (14, 22)
        reset(w, h, samples=160)
        thread = mat("thread", "#c9a877", rough=0.72, sss=0.15, spec=0.25)
        rings = []
        for i in range(41):  # a twisted cord that rises out of one hole and dives into the next
            t = i / 40
            along, arch = (t - 0.5) * 16.5, math.sin(math.pi * t) ** 0.55
            r = 2.05 * (0.55 + 0.45 * arch)
            ring = []
            for k in range(28):
                a = 2 * math.pi * k / 28
                rr = r * (1 + 0.13 * math.cos(3 * a + t * 26))
                ring.append((along + 0.4 * math.cos(3 * a + t * 26), rr * math.cos(a), -0.6 + 2.0 * arch + rr * math.sin(a)))
            rings.append(ring)
        verts = [(x / 100, y / 100, z / 100) for ring in rings for x, y, z in ring]
        faces = [(i * 28 + k, (i + 1) * 28 + k, (i + 1) * 28 + (k + 1) % 28, i * 28 + (k + 1) % 28) for i in range(40) for k in range(28)]
        me = bpy.data.meshes.new("thread")
        me.from_pydata(verts, [], faces)
        me.update()
        o = link("thread", me, thread, angle=80)
        o.rotation_euler = (0, 0, math.radians(rot))
        for x in (-8.6, 8.6):  # needle holes
            hole = lathe([(1.7, 0.02), (1.2, 0.05), (0, 0.05)], mat("hole", "#050302", rough=0.9), n=32)
            hole.location = ((x, 0, 0) if rot == 0 else (0, x, 0))
            hole.location = tuple(v / 100 for v in hole.location)
        render(name, 1.5)


PARTS = {f.__name__: f for f in (jog, jog_strip, knob, fader, keys, pads, transport, toggle, rocker, screws, badge, bezels, slot, handle, stitches)}

if __name__ == "__main__":
    for part in sys.argv[1:] or PARTS:
        PARTS[part]()
