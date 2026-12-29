/** Fourteen-segment characters, slanted, as printed on a fluorescent display. */
const SEG: Record<string, string> = {
  0: "abcdef", 1: "bc", 2: "abdegG", 3: "abcdgG", 4: "bcfgG", 5: "acdfgG", 6: "acdefgG", 7: "abc", 8: "abcdefgG", 9: "abcdfgG", "-": "gG",
};
const ALL = "abcdefgGhijklm";

/** One character, h high. `on` colours the lit segments, `off` the others; null leaves them out. */
function character(g: CanvasRenderingContext2D, ch: string, x: number, y: number, w: number, h: number, on: string | null, off: string | null) {
  const t = w * 0.15, lean = w * 0.078, m = h / 2, q = t * 0.35, c = w / 2;
  const at: Record<string, [number, number, number, number]> = {
    a: [0, 0, w, 0], b: [w, 0, w, m], c: [w, m, w, h], d: [0, h, w, h], e: [0, m, 0, h], f: [0, 0, 0, m], g: [0, m, c, m], G: [c, m, w, m],
    h: [t * 0.7, t, c - t * 0.5, m - t * 0.6], i: [c, 0, c, m], j: [w - t * 0.7, t, c + t * 0.5, m - t * 0.6],
    k: [t * 0.7, h - t, c - t * 0.5, m + t * 0.6], l: [c, m, c, h], m: [w - t * 0.7, h - t, c + t * 0.5, m + t * 0.6],
  };
  for (const s of ALL) {
    const colour = (SEG[ch] ?? "").includes(s) ? on : off;
    if (!colour) continue;
    const [x0, y0, x1, y1] = at[s], l = Math.hypot(x1 - x0, y1 - y0);
    g.save();
    g.translate(x + x0 + ((h - y0) * lean) / h, y + y0);
    g.rotate(Math.atan2(y1 - y0, x1 - x0));
    g.fillStyle = colour;
    g.beginPath();
    g.moveTo(q, 0);
    g.lineTo(q + t / 2, -t / 2);
    g.lineTo(l - q - t / 2, -t / 2);
    g.lineTo(l - q, 0);
    g.lineTo(l - q - t / 2, t / 2);
    g.lineTo(q + t / 2, t / 2);
    g.fill();
    g.restore();
  }
}

export function digits(g: CanvasRenderingContext2D, s: string, x: number, y: number, h: number, on: string | null, off: string | null) {
  const w = h * 0.56;
  [...s].forEach((c, i) => character(g, c, x + i * w * 1.42, y, w, h, on, off));
}
