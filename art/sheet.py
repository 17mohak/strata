"""Contact sheet of baked parts on a graphite backdrop, for eyeballing."""
import sys
from pathlib import Path
from PIL import Image
P = Path(__file__).resolve().parent.parent / "frontend/public/hw"
names = sys.argv[2:]
ims = [Image.open(P / f"{n}.webp").convert("RGBA") for n in names]
W, x, y, rowh, pos = 1500, 10, 10, 0, []
for im in ims:
    if x + im.width > W: x, y, rowh = 10, y + rowh + 10, 0
    pos.append((x, y)); x += im.width + 10; rowh = max(rowh, im.height)
bg = Image.new("RGBA", (W, y + rowh + 10), (58, 61, 66, 255))
for im, p in zip(ims, pos): bg.alpha_composite(im, p)
bg.convert("RGB").save(sys.argv[1])
