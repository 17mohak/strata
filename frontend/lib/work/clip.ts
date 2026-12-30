/**
 * Fifteen seconds of a mashup as an upright video with its sound: both songs, the drop, and what comes of it. It is made picture by picture
 * from what was measured and mixed from the layers, not filmed off the screen, so a slow phone gets the same film as a fast computer.
 */
import { mixdown } from "../audio/mixdown.ts";
import { GUEST } from "../audio/protocol.ts";
import { SAMPLE_RATE, STEMS, type Stem } from "../engine/types.ts";
import { safeName } from "../export/zip.ts";
import { Display } from "../screen/display.ts";
import { AMBER, RED } from "../screen/palette.ts";
import { controls, deck, type Strip } from "../state/deck.ts";
import type { StackState } from "../state/stack.ts";

const W = 1080, H = 1920, FPS = 30, SECONDS = 15, TUBES: [number, number] = [W, 860], TOP = 560, M = 72;
const VIDEO = 6_000_000, AUDIO = 192_000;
/** a decibel to spare, because AAC gives peaks back a little higher than it got them */
const SPARE = 0.89;
const ADDRESS = "strata.mohak.codes";

export interface ClipSong { title: string; artist: string; demo?: { licence: string; licenceUrl: string } }
export interface ClipScene { at: number; a: Record<Stem, Strip>; b: Record<Stem, Strip>; levels: { slot: number; value: number }[] }
export interface ClipPlan {
  voice: ClipSong;
  beat: ClipSong;
  /** seconds of the deck's clock */
  from: number;
  drop: number;
  /** the beat as it looks here, and how much later than it was laid it is heard */
  guest: StackState;
  shift: number;
  /** in order, the first one from the start */
  scenes: ClipScene[];
}

/** Who made what, under which terms, and that it was changed: what the licences of the demo songs ask for. Songs of one's own have none. */
export function credits({ voice, beat }: Pick<ClipPlan, "voice" | "beat">): string[] {
  const with_ = [voice, beat].filter((s) => s.demo);
  if (!with_.length) return [];
  return [...with_.map((s) => `${s.title} by ${s.artist}, ${s.demo!.licence}`), "Split into layers and mixed with Strata.", ...new Set(with_.map((s) => s.demo!.licenceUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")))];
}

/** Can this browser write such a file? */
export async function canClip(): Promise<boolean> {
  if (typeof VideoEncoder === "undefined") return false;
  const { canEncodeVideo } = await import("mediabunny");
  return canEncodeVideo("avc", { width: W, height: H, bitrate: VIDEO });
}

export async function makeClip(plan: ClipPlan, progress: (done: number) => void, signal: AbortSignal): Promise<File> {
  if (!(await canClip())) throw new Error("This browser cannot write a video. A current Chrome, Edge or Safari can.");
  const { AudioSample, AudioSampleSource, BufferTarget, canEncodeAudio, CanvasSource, Mp4OutputFormat, Output } = await import("mediabunny");
  // AAC is what every phone and every app plays. Some browsers cannot write it, so those fetch a small encoder.
  if (!(await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: SAMPLE_RATE, bitrate: AUDIO }))) (await import("@mediabunny/aac-encoder")).registerAacEncoder();
  signal.throwIfAborted();

  // ---- everything it needs, as it is now
  const s = { ...deck.get(), phase: "open" as const, playing: true, loop: null, view: "deck" as const }, both = plan.guest, moved = Math.round(plan.shift * SAMPLE_RATE);
  const length = Math.min(SECONDS, s.total - plan.from), first = Math.round(plan.from * SAMPLE_RATE), frames = Math.round(length * SAMPLE_RATE);
  const slots = STEMS.flatMap((_, k) => [k, GUEST + k]), pcm = [];
  for (const slot of slots) {
    const from = slot < GUEST ? first : first - moved;
    pcm.push(await controls.player.readPcm(slot, from, from + frames));
  }
  signal.throwIfAborted();
  const [left, right] = mixdown(pcm, plan.scenes.map(({ at, levels }) => ({ at: Math.max(0, Math.round(at * SAMPLE_RATE) - first), levels: slots.map((slot) => levels.find((l) => l.slot === slot)!.value) })), SAMPLE_RATE, SAMPLE_RATE * 0.4);

  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = canvas.getContext("2d")!, display = new Display(null, document.createElement("canvas"));
  await document.fonts.ready;
  const paper = print(plan), red = print(plan, true);

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const picture = new CanvasSource(canvas, { codec: "avc", bitrate: VIDEO, keyFrameInterval: 2 }), sound = new AudioSampleSource({ codec: "aac", bitrate: AUDIO });
  output.addVideoTrack(picture, { frameRate: FPS });
  output.addAudioTrack(sound);
  output.setMetadataTags({ title: `${plan.voice.title} over ${plan.beat.title}`, artist: [plan.voice.artist, plan.beat.artist].filter(Boolean).join(", "), comment: [ADDRESS, ...credits(plan)].join("\n") });
  try {
    await output.start();
    const total = Math.round(length * FPS);
    for (let i = 0; i < total; i++) {
      const t = plan.from + i / FPS, scene = plan.scenes.findLast((x) => i === 0 || t >= x.at) ?? plan.scenes[0];
      display.still(TUBES, { ...s, strips: scene.a }, { ...both, strips: scene.b }, t, 1 / FPS);
      g.drawImage(t < plan.drop ? red : paper, 0, 0);
      g.drawImage(display.canvas, 0, TOP);
      await picture.add(i / FPS, 1 / FPS);
      // the sound of this second goes in beside its picture
      if (i % FPS === 0) {
        const at = (i / FPS) * SAMPLE_RATE, n = Math.min(SAMPLE_RATE, frames - at), data = new Float32Array(2 * n);
        for (let x = 0; x < n; x++) {
          data[x] = left[at + x] * SPARE;
          data[n + x] = right[at + x] * SPARE;
        }
        const sample = new AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate: SAMPLE_RATE, timestamp: i / FPS });
        await sound.add(sample);
        sample.close();
      }
      if (i % 5 === 0) {
        progress(i / total);
        await new Promise((r) => setTimeout(r)); // the deck plays on meanwhile
        signal.throwIfAborted();
      }
    }
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  return new File([output.target.buffer!], `${safeName(`${plan.voice.title} x ${plan.beat.title}`)} mashup.mp4`, { type: "video/mp4" });
}

/** Everything around the tubes. It never moves, so it is drawn twice: for while the two songs fight, and for after. */
function print(plan: ClipPlan, fight = false) {
  const c = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = c.getContext("2d")!, css = getComputedStyle(document.documentElement);
  const label = `${css.getPropertyValue("--label")}, Arial`, mono = css.getPropertyValue("--mono") || "monospace";
  /** one line, made smaller until it fits, and cut if it still does not */
  const line = (text: string, y: number, size: number, colour: string, font = label, weight = 800) => {
    const set = (px: number) => (g.font = `${weight} ${font === label ? "expanded " : ""}${px}px ${font}`);
    let px = size, s = text;
    for (set(px); px > size * 0.62 && g.measureText(s).width > W - 2 * M; set(px)) px -= 1;
    while (s.length > 1 && g.measureText(s === text ? s : `${s}...`).width > W - 2 * M) s = s.slice(0, -1).trimEnd();
    g.fillStyle = colour;
    g.fillText(s === text ? s : `${s}...`, M, y);
  };
  g.fillStyle = "#050807";
  g.fillRect(0, 0, W, H);
  line("STRATA", 176, 44, "#f3efe5", label, 900);
  for (const [name, song, y] of [["VOICE", plan.voice, 262], ["BEAT", plan.beat, 422]] as const) {
    line(name, y, 25, fight ? RED : AMBER);
    line(song.title, y + 58, 56, "#f3efe5");
    line(song.artist, y + 98, 28, "#a9b5b0", mono, 500);
  }
  line(ADDRESS, 1512, 62, "#f3efe5", label, 900);
  line("Pick a voice. Pick a beat.", 1558, 30, AMBER, mono, 600);
  credits(plan).forEach((text, i) => line(text, 1616 + i * 31, 22, "#8b9691", mono, 500));
  return c;
}
