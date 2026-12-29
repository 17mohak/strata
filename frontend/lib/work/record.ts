/** Records the split as it happens: the main screen and the deck's own sound, for about ten seconds. */
import { controls, deck } from "../state/deck.ts";
import type { Display } from "../screen/display.ts";

let source: Display | null = null;
export const setRecordSource = (s: typeof source) => (source = s);

const TYPES = ["video/mp4;codecs=avc1.64002A,mp4a.40.2", "video/mp4;codecs=avc1.640028,mp4a.40.2", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/mp4", "video/webm"];
const W = 1920, H = 1080, TALL = 800; // the screen keeps its own shape, with room for the names above and below
const VIDEO = { videoBitsPerSecond: 14_000_000, audioBitsPerSecond: 192_000 };

/** Does the file open with a picture of the right width? Some browsers say yes to a format and then record sound alone. */
async function hasPicture(blob: Blob, width: number): Promise<boolean> {
  if (blob.size < 20_000) return false;
  const video = document.createElement("video"), url = URL.createObjectURL(blob);
  video.src = url;
  await new Promise((ok) => {
    video.onloadeddata = video.onerror = ok;
    setTimeout(ok, 3000);
  });
  URL.revokeObjectURL(url);
  return video.videoWidth === width;
}

/** Try a format on moving noise. An encoder can need two seconds to wake up, so a failed short try gets a longer one. */
async function delivers(type: string, w: number, h: number): Promise<boolean> {
  for (const ms of [800, 3000]) {
    const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h }), g = canvas.getContext("2d")!, stream = canvas.captureStream(60);
    try {
      const rec = new MediaRecorder(stream, { mimeType: type, ...VIDEO }), parts: Blob[] = [], done = new Promise((r) => (rec.onstop = r));
      rec.ondataavailable = (e) => parts.push(e.data);
      rec.start(100);
      for (const t0 = performance.now(); performance.now() - t0 < ms; await new Promise((r) => requestAnimationFrame(r)))
        for (let i = 0; i < 40; i++) {
          g.fillStyle = `hsl(${Math.random() * 360} 70% 50%)`;
          g.fillRect(Math.random() * w, Math.random() * h, 160, 90);
        }
      rec.stop();
      await done;
      if (await hasPicture(new Blob(parts, { type }), w)) return true;
    } catch {
      return false;
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }
  }
  return false;
}

const refused = new Set<string>();
let chosen: string | null = null;

/** Records until a file has both picture and sound. The first format nearly always does. */
export async function recordSplit(onProgress: (seconds: number) => void): Promise<{ blob: Blob; type: string }> {
  for (const type of TYPES) {
    if (refused.has(type) || (chosen && chosen !== type) || !MediaRecorder.isTypeSupported(type)) continue;
    if (chosen === type || (await delivers(type, W, H))) {
      const blob = await take(type, onProgress);
      if (await hasPicture(blob, W)) return { blob, type: (chosen = type) };
    }
    refused.add(type);
    chosen = null;
  }
  refused.clear();
  throw new Error("This browser cannot record video.");
}

async function take(type: string, onProgress: (seconds: number) => void): Promise<Blob> {
  const { analysis: a, song } = deck.get();
  if (!source || !a || !song) throw new Error("There is nothing on the screen to record.");
  const display = source;
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = canvas.getContext("2d")!;
  const label = getComputedStyle(document.documentElement).getPropertyValue("--label"), mono = getComputedStyle(document.documentElement).getPropertyValue("--mono");
  const bar = (60 * a.grid.beatsPerBar) / a.grid.bpm;
  const drop = a.events.find((e) => e.kind === "drop") ?? a.sections[1] ?? { time: 0 };
  const at = "time" in drop ? drop.time : drop.start;
  const from = Math.max(0, at - 2 * bar), length = Math.min(12, at - from + Math.max(6, 3 * bar));

  display.shoot([W, TALL]);
  controls.toSolid();
  controls.player.seek(from);
  await new Promise((r) => setTimeout(r, 700)); // let the tubes close and the lamps settle
  const paint = () => {
    g.fillStyle = "#050807";
    g.fillRect(0, 0, W, H);
    g.drawImage(display.canvas, 0, (H - TALL) / 2, W, TALL);
    g.fillStyle = "#f3efe5";
    g.font = `900 expanded 44px ${label}`;
    g.fillText("STRATA", 48, 92);
    g.fillStyle = "#ff8a1f";
    g.font = `700 24px ${mono}`;
    g.textAlign = "right";
    g.fillText([song.title, song.artist].filter(Boolean).join(", ") + (song.demo ? `  ${song.demo.licence}` : ""), W - 48, H - 58);
    g.textAlign = "left";
  };
  const audio = controls.player.stream();
  const stream = new MediaStream([...canvas.captureStream(60).getVideoTracks(), ...audio.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: type, ...VIDEO });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const done = new Promise<void>((r) => (rec.onstop = () => r()));
  const off = display.tap(paint);
  try {
    rec.start(500);
    if (!deck.get().playing) controls.toggle();
    const lead = at - from - 0.62; // the display breaks on the first beat that is half a second away; that is the drop
    let cracked = false;
    await new Promise<void>((finish) => {
      const id = window.setInterval(() => {
        const t = controls.position - from;
        onProgress(Math.max(0, length - t));
        if (!cracked && t >= lead) {
          cracked = true;
          controls.crack(false);
        }
        if (t >= length || !deck.get().playing) {
          window.clearInterval(id);
          finish();
        }
      }, 30);
    });
  } finally {
    rec.stop();
    off();
    display.shoot(null);
    audio.stop();
    if (deck.get().playing) controls.toggle();
  }
  await done;
  return new Blob(parts, { type });
}
