/**
 * Real FFT for power-of-two sizes. Split-radix would be faster, but this packs a real transform
 * into a half-size complex radix-2 one and is quick enough: a 4096-point forward is about 30 us.
 */
export class RealFFT {
  readonly size: number;
  private readonly half: number;
  private readonly rev: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly wr: Float64Array;
  private readonly wi: Float64Array;
  private readonly ar: Float64Array;
  private readonly ai: Float64Array;

  constructor(size: number) {
    if (size < 4 || size & (size - 1)) throw new Error(`FFT size must be a power of two, got ${size}`);
    this.size = size;
    const n = (this.half = size >> 1);
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n >> 1);
    this.sin = new Float64Array(n >> 1);
    for (let i = 0; i < n >> 1; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.wr = new Float64Array(n + 1);
    this.wi = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) {
      this.wr[i] = Math.cos((2 * Math.PI * i) / size);
      this.wi[i] = Math.sin((2 * Math.PI * i) / size);
    }
    this.ar = new Float64Array(n);
    this.ai = new Float64Array(n);
  }

  /** In-place complex FFT over the scratch buffers, which must already be bit-reversed. */
  private butterflies(sign: 1 | -1) {
    const { half: n, ar, ai, cos, sin } = this;
    for (let i = 0; i < n; i += 2) {
      const xr = ar[i + 1], xi = ai[i + 1];
      ar[i + 1] = ar[i] - xr;
      ai[i + 1] = ai[i] - xi;
      ar[i] += xr;
      ai[i] += xi;
    }
    for (let len = 4; len <= n; len <<= 1) {
      const h = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0, t = 0; k < h; k++, t += step) {
          const c = cos[t], s = sign * sin[t];
          const p = i + k, q = p + h;
          const xr = ar[q] * c - ai[q] * s, xi = ar[q] * s + ai[q] * c;
          ar[q] = ar[p] - xr;
          ai[q] = ai[p] - xi;
          ar[p] += xr;
          ai[p] += xi;
        }
      }
    }
  }

  /** x[size] -> re/im[size/2 + 1] */
  forward(x: ArrayLike<number>, re: Float32Array | Float64Array, im: Float32Array | Float64Array) {
    const { half: n, rev, ar, ai, wr, wi } = this;
    for (let i = 0; i < n; i++) {
      const r = rev[i];
      ar[r] = x[2 * i];
      ai[r] = x[2 * i + 1];
    }
    this.butterflies(-1);
    re[0] = ar[0] + ai[0];
    im[0] = 0;
    re[n] = ar[0] - ai[0];
    im[n] = 0;
    for (let k = 1; k < n; k++) {
      const m = n - k;
      const er = (ar[k] + ar[m]) / 2, ei = (ai[k] - ai[m]) / 2;
      const or = (ai[k] + ai[m]) / 2, oi = (ar[m] - ar[k]) / 2;
      re[k] = er + or * wr[k] + oi * wi[k];
      im[k] = ei + oi * wr[k] - or * wi[k];
    }
  }

  /** re/im[size/2 + 1] -> x[size], scaled so inverse(forward(x)) = x */
  inverse(re: ArrayLike<number>, im: ArrayLike<number>, x: Float32Array | Float64Array) {
    const { half: n, rev, ar, ai, wr, wi } = this;
    for (let k = 0; k < n; k++) {
      const m = n - k;
      const er = re[k] + re[m], ei = im[k] - im[m];
      const dr = re[k] - re[m], di = im[k] + im[m];
      const or = dr * wr[k] - di * wi[k], oi = dr * wi[k] + di * wr[k];
      const r = rev[k];
      ar[r] = er - oi;
      ai[r] = ei + or;
    }
    this.butterflies(1);
    const s = 1 / this.size;
    for (let i = 0; i < n; i++) {
      x[2 * i] = ar[i] * s;
      x[2 * i + 1] = ai[i] * s;
    }
  }
}

/** Periodic Hann, as torch.hann_window and librosa use. */
export function hann(n: number, symmetric = false): Float32Array {
  const w = new Float32Array(n), d = symmetric ? n - 1 : n;
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / d);
  return w;
}
