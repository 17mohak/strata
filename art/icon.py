"""Strata's app icon, number 30 of the ones tried: four faders on brushed metal, one per layer, built from the same materials
and light as the hardware in bake.py.

Usage:  .venv/Scripts/python.exe icon.py     Writes out/icon.png (rounded, clear corners) and out/icon_full.png (fills the
square, for phones that cut their own corners). Then: node scripts/icons.mjs in frontend.
"""
import bpy
import numpy as np
from PIL import Image, ImageChops, ImageFilter

import bake as B

COLOURS = [B.STEM[s] for s in ("vocals", "other", "bass", "drums")]
SIZE, RADIUS, PIXELS = 200, 45, 1024


def brushed(color="#6d7176", rough=0.3):
    """Metal with long horizontal scratches."""
    m = B.mat("brushed", color, metal=1.0, rough=rough, aniso=0.5)
    n, ln = m.node_tree.nodes, m.node_tree.links
    tc, mp, tex, bump = (n.new(f"ShaderNode{k}") for k in ("TexCoord", "Mapping", "TexNoise", "Bump"))
    mp.inputs["Scale"].default_value = (1.2, 95, 1)
    tex.inputs["Scale"].default_value, tex.inputs["Detail"].default_value = 3, 6
    bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = 0.3, 0.004
    ln.new(tc.outputs["Object"], mp.inputs[0])
    ln.new(mp.outputs[0], tex.inputs["Vector"])
    ln.new(tex.outputs[0], bump.inputs["Height"])
    ln.new(bump.outputs[0], n["Principled BSDF"].inputs["Normal"])
    return m


def faders():
    for i, (c, y) in enumerate(zip(COLOURS, (44, -14, 22, -40))):
        x = (i - 1.5) * 42
        B.frame(15, 158, 7.4, 4, -0.5, 1.8, B.mat("edge", "#8d9196", metal=1.0, rough=0.25), bevel=0.8, x=x)
        B.slab(8, 151, 4, 0, 0.2, B.mat("void", "#020202", rough=0.8), bevel=0.05, x=x)
        light = B.mat("fill", c, rough=0.3, emit=c, strength=0.9)
        B.slab(4.4, y + 74, 2, 0.2, 0.8, light, bevel=0.2, x=x, y=(y - 74) / 2)
        cap = B.mat("cap", "#b7bbc0", metal=1.0, rough=0.24)
        B.slab(35, 40, 5, 1, 15, B.mat("skirt", "#141517", rough=0.4, coat=0.4), bevel=3, x=x, y=y)
        for k in (-13.5, -9.6, 9.6, 13.5):
            B.slab(31, 3.2, 1.2, 12, 20.5, cap, bevel=1.1, x=x, y=y + k)
        B.slab(31, 15, 2, 12, 18, cap, bevel=1.5, x=x, y=y)
        B.slab(31, 5, 1, 16, 19.6, B.mat("line", c, rough=0.3, emit=c, strength=0.6), bevel=0.7, x=x, y=y)

# ---------------------------------------------------------------- the letter S

def ess(r=33, tip=28, n=40, w=1.18):
    """The middle line of an S: two arcs, top one first. Units: u."""
    pts = []
    for i in range(n + 1):
        a = math.radians(tip + (270 - tip) * i / n)
        pts.append((r * w * math.cos(a), r + r * math.sin(a)))
    for i in range(1, n + 1):
        a = math.radians(90 - (270 - tip) * i / n)
        pts.append((r * w * math.cos(a), -r + r * math.sin(a)))
    return pts


def bloom(im):
    """What a lens does around bright lamps."""
    rgb = im.convert("RGB")
    hot = Image.fromarray((np.clip(np.asarray(rgb).astype("f4").max(2, keepdims=True) - 170, 0, 85) / 85 * np.asarray(rgb)).astype("u1"))
    glow = ImageChops.add(hot.filter(ImageFilter.GaussianBlur(5)), hot.filter(ImageFilter.GaussianBlur(16)))
    out = ImageChops.screen(rgb, glow.point(lambda v: int(v * 0.24)))
    out.putalpha(im.getchannel("A"))
    return out


if __name__ == "__main__":
    for name, wide in (("icon", SIZE), ("icon_full", 236)):
        B.PX = PIXELS / wide
        s = B.reset(wide, wide, catcher=False, samples=64)
        s.render.threads = 8
        s.render.resolution_x = s.render.resolution_y = PIXELS
        if name == "icon":
            B.slab(SIZE, SIZE, RADIUS, -16, 0, brushed(), bevel=6, steps=10, seg=20)
        else:
            B.slab(300, 300, 10, -16, 0, brushed(), bevel=2)
        faders()
        s.render.filepath = str(B.OUT / f"{name}.png")
        bpy.ops.render.render(write_still=True)
        bloom(Image.open(s.render.filepath).convert("RGBA")).save(s.render.filepath)
        print(name, flush=True)
