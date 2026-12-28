/** Browser and home screen pictures from the renders of art/icon.py: node scripts/icons.mjs. app/icon.svg is the same icon, drawn plainly for tiny tabs. */
import sharp from "sharp";

const png = (from, size, to) => sharp(`../art/out/${from}.png`).resize(size, size, { kernel: "lanczos3" }).png({ palette: true, quality: 95 }).toFile(to);
await Promise.all([
  ...[192, 512].flatMap((n) => [png("icon", n, `public/icon-${n}.png`), png("icon_full", n, `public/icon-${n}-full.png`)]),
  png("icon_full", 180, "app/apple-icon.png"),
]);
