"""Seamless leather and brushed-metal tiles, computed as height fields and lit from the top.

Leather is periodic cellular noise (the pebbles) with warped creases; brushed metal is noise
smeared along x. Both wrap exactly, so the browser can tile them at any window size.
"""
from pathlib import Path

import numpy as np
from PIL import Image

PUBLIC = Path(__file__).resolve().parent.parent / "frontend" / "public" / "hw"
rng = np.random.default_rng(11)


def periodic_noise(n, beta, lo=1, hi=None):
    """Tileable noise with a power-law spectrum between two frequencies (cycles per tile)."""
    f = np.hypot(*np.meshgrid(np.fft.fftfreq(n, 1 / n), np.fft.fftfreq(n, 1 / n)))
    amp = np.where((f >= lo) & (f <= (hi or n)), np.maximum(f, 1) ** -beta, 0)
    x = np.fft.ifft2(np.fft.fft2(rng.normal(size=(n, n))) * amp).real
    return (x - x.mean()) / x.std()


def cells(n, count, wx, wy):
    """Distance to the nearest and second-nearest of `count` jittered points on a torus."""
    g = int(np.sqrt(count))
    iy, ix = np.mgrid[0:g, 0:g]
    pts = np.stack([(ix + 0.5 + rng.uniform(-0.42, 0.42, (g, g))) / g, (iy + 0.5 + rng.uniform(-0.42, 0.42, (g, g))) / g], -1)
    yy, xx = np.mgrid[0:n, 0:n] / n
    xx, yy = xx + wx, yy + wy
    f1, f2 = np.full((n, n), 9.0), np.full((n, n), 9.0)
    cx, cy = np.floor(xx * g).astype(int), np.floor(yy * g).astype(int)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            jx, jy = (cx + dx), (cy + dy)
            p = pts[jy % g, jx % g]
            px, py = p[..., 0] + np.floor(jx / g), p[..., 1] + np.floor(jy / g)
            d = np.hypot(px - xx, py - yy) * g
            f2 = np.minimum(f2, np.maximum(d, f1))
            f1 = np.minimum(f1, d)
    return f1, f2


def shade(h, scale, base, spec=0.25, gloss=18, ambient=0.5):
    """Lambert + Blinn under a light above the top edge of the screen."""
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * scale
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * scale
    n = np.stack([-gx, -gy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    light = np.array([0.08, -0.72, 0.69])
    light /= np.linalg.norm(light)
    half = light + np.array([0, 0, 1])
    half /= np.linalg.norm(half)
    diff = np.clip(n @ light, 0, 1) / light[2]
    sp = np.clip(n @ half, 0, 1) ** gloss
    return base * (ambient + (1 - ambient) * diff)[..., None] + spec * (sp - np.median(sp)).clip(0)[..., None]


def leather(n=640):
    wx, wy = periodic_noise(n, 1.6, 2, 24) * 0.004, periodic_noise(n, 1.6, 2, 24) * 0.004
    f1, f2 = cells(n, 34 * 34, wx, wy)
    pebble = np.clip((f2 - f1) * 1.9, 0, 1) ** 0.55  # flat tops, tight valleys
    g1, g2 = cells(n, 90 * 90, wx * 0.5, wy * 0.5)
    pores = np.clip((g2 - g1) * 1.6, 0, 1)
    h = pebble + 0.13 * pores + 0.10 * periodic_noise(n, 1.4, 2, 12) + 0.03 * periodic_noise(n, 0.2, 40, 200)
    tone = 1 + 0.05 * periodic_noise(n, 1.8, 1, 8)
    base = np.array([0.128, 0.086, 0.066])[None, None] * tone[..., None] * (0.45 + 0.55 * pebble)[..., None]
    img = shade(h, 1.55, base, spec=0.085, gloss=14, ambient=0.35)
    save(img, "leather", 86)


def brushed(n=512):
    f = np.abs(np.fft.fftfreq(n, 1 / n))
    fx, fy = np.meshgrid(f, f)
    amp = np.exp(-((fx / 3.2) ** 1.1)) * (0.35 + np.exp(-((fy / 150) ** 2)))
    amp[0, 0] = 0
    x = np.fft.ifft2(np.fft.fft2(rng.normal(size=(n, n))) * amp).real
    x /= x.std()
    scratch = np.zeros((n, n))
    for _ in range(26):  # a few longer, brighter hairlines
        y, x0, ln = rng.integers(n), rng.integers(n), rng.integers(60, 340)
        prof = np.sin(np.linspace(0, np.pi, ln)) * rng.uniform(0.5, 1.6)
        scratch[y, (x0 + np.arange(ln)) % n] += prof
    v = 0.5 + 0.055 * x + 0.035 * scratch
    img = np.repeat(v[..., None], 3, -1) * np.array([0.985, 1.0, 1.02])
    save(img, "brushed", 82)


def rock(n=512):
    """Neutral sediment tile for the layers: fine bedding planes, grit and the odd inclusion."""
    warp = periodic_noise(n, 2.0, 1, 10) * 9
    yy = (np.mgrid[0:n, 0:n][0] + warp) / n * 2 * np.pi
    beds = sum(np.sin(k * yy + rng.uniform(0, 6.28)) / k**0.55 for k in (5, 9, 14, 23, 37, 58))
    grit = periodic_noise(n, 0.35, 30, 250)
    f1, f2 = cells(n, 22 * 22, np.zeros((n, n)), np.zeros((n, n)))
    stones = np.clip(0.36 - f1, 0, 1) * 2
    mask = (periodic_noise(n, 1.2, 3, 20) > 1.0)
    h = 0.35 * beds + 0.35 * grit + 1.6 * stones * mask
    img = shade(h, 0.45, np.array([0.6, 0.6, 0.6])[None, None] * (1 + 0.10 * beds + 0.07 * grit)[..., None], spec=0.1, gloss=10, ambient=0.5)
    save(img, "rock", 84)


def save(img, name, q):
    im = Image.fromarray((np.clip(img, 0, 1) * 255).astype("u1"))
    im.save(PUBLIC / f"{name}.webp", quality=q, method=6)
    print(name, im.size, (PUBLIC / f"{name}.webp").stat().st_size // 1024, "KB", "mean", round(float(img.mean()), 3))


if __name__ == "__main__":
    leather(), brushed(), rock()
