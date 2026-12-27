/** Records the split as it happens: the glass picture and the deck's own sound, for about ten seconds. */
import { barTime } from "../engine/metre.ts";
import { controls, deck } from "../state/deck.ts";
import type { Stage } from "../screen/stage.ts";

let source: { stage: Stage; overlay: HTMLCanvasElement } | null = null;
export const setRecordSource = (s: typeof source) => (source = s);

const TYPES = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];

export async function recordSplit(onProgress: (seconds: number) => void): Promise<{ blob: Blob; type: string }> {
  const { analysis: a, song } = deck.get();
  if (!source || !a || !song) throw new Error("There is nothing on the screen to record.");
  const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("This browser cannot record video.");
  const { stage, overlay } = source;
  const W = 1920, H = 1080, canvas = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = canvas.getContext("2d")!;
  const label = getComputedStyle(document.documentElement).getPropertyValue("--label"), mono = getComputedStyle(document.documentElement).getPropertyValue("--mono");
  const bar = (60 * a.grid.beatsPerBar) / a.grid.bpm;
  const drop = a.events.find((e) => e.kind === "drop") ?? a.sections[1] ?? { time: 0 };
  const at = "time" in drop ? drop.time : drop.start;
  const from = Math.max(0, at - 2 * bar), length = Math.min(12, at - from + Math.max(6, 3 * bar));

  controls.toSolid();
  controls.player.seek(from);
  await new Promise((r) => setTimeout(r, 700)); // let the camera settle on the closed block
  const paint = () => {
    const src = stage.renderer.domElement, k = Math.max(W / src.width, (H * 0.86) / src.height);
    g.fillStyle = "#030404";
    g.fillRect(0, 0, W, H);
    const w = src.width * k, h = src.height * k;
    g.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
    g.drawImage(overlay, (W - w) / 2, (H - h) / 2, w, h);
    g.fillStyle = "#f3efe5";
    g.font = `900 44px ${label}`;
    g.fontStretch = "expanded";
    g.fillText("STRATA", 64, 96);
    g.fillStyle = "#ff8a1f";
    g.font = `700 24px ${mono}`;
    g.fillText([song.title, song.artist].filter(Boolean).join(", ") + (song.demo ? `  ${song.demo.licence}` : ""), 64, H - 58);
  };
  const audio = controls.player.stream();
  const stream = new MediaStream([...canvas.captureStream(60).getVideoTracks(), ...audio.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 14_000_000, audioBitsPerSecond: 192_000 });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const done = new Promise<void>((r) => (rec.onstop = () => r()));
  const off = stage.tap(paint);
  try {
    rec.start(500);
    if (!deck.get().playing) controls.toggle();
    const lead = at - from - 0.62; // the break comes 0.62 s after the key is pressed; land it on the drop
    let cracked = false;
    await new Promise<void>((finish) => {
      const id = window.setInterval(() => {
        const t = controls.position - from;
        onProgress(Math.max(0, length - t));
        if (!cracked && t >= lead) {
          cracked = true;
          controls.crack();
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
    audio.stop();
    if (deck.get().playing) controls.toggle();
  }
  await done;
  return { blob: new Blob(parts, { type }), type };
}
