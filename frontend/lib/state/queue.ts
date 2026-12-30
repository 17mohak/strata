/**
 * Many songs at once. They wait in line and are split, analysed and put in the crate one by one, without touching the deck.
 * The song on the deck always goes first: when it needs the splitter, the one in the background steps back and starts again later.
 */
import type { BarLevels } from "../engine/events.ts";
import { STEMS, type Analysis, type Stem } from "../engine/types.ts";
import type { FromWorker, ToListener, ToSplitter } from "../work/protocol.ts";
import { keepOriginal, tendDrive } from "./drive.ts";
import { getSong, hashFile, putSong, saveAudio, updateSong } from "./library.ts";
import { Store } from "./store.ts";
import { readTags } from "./tags.ts";
import { countSong } from "./titles.ts";

export interface Waiting {
  key: number;
  name: string;
  state: "waiting" | "working" | "done" | "failed";
  text: string;
  progress: number | null;
}
export interface QueueState {
  songs: Waiting[];
  /** the graphics chip is splitting in the background */
  gpu: boolean;
}
export const queue = new Store<QueueState>({ songs: [], gpu: false });

/** What the queue needs from the deck. */
export interface Hands {
  busy: () => boolean;
  decode: (data: ArrayBuffer) => Promise<AudioBuffer>;
  splitter: (m: ToSplitter, t?: Transferable[]) => void;
  listener: (m: ToListener, t?: Transferable[]) => void;
  models: () => string;
  /** a song reached the crate */
  saved: (id: string) => void;
}

const AUDIO = /\.(mp3|wav|flac|m4a|aac|ogg|opus|aif|aiff|webm|mp4)$/i;
export const isSong = (f: { name: string; type: string }) => /^(audio|video)\//.test(f.type) || AUDIO.test(f.name);
export const nameOf = (fileName: string): [artist: string, title: string] => {
  const name = fileName.replace(/\.[^.]+$/, "").replace(/_/g, " "), cut = name.indexOf(" - ");
  return cut < 0 ? ["", name] : [name.slice(0, cut), name.slice(cut + 3)];
};

class SteppedBack extends Error {}
type Pcm = [Int16Array, Int16Array];

export class Line {
  private files = new Map<number, File>();
  private next = 1;
  private running = false;
  /** background jobs count from here, so that they never meet the deck's own numbers */
  private number = 1_000_000;
  private now: { job: number; hear: (m: FromWorker) => void; stop: (e: Error) => void } | null = null;
  private readonly hands: Hands;

  constructor(hands: Hands) {
    this.hands = hands;
  }

  add(files: File[]) {
    const fresh = files.map((f): Waiting => {
      const key = this.next++;
      this.files.set(key, f);
      return { key, name: nameOf(f.name).filter(Boolean).join(" - "), state: "waiting", text: "Waiting", progress: null };
    });
    // what is finished makes way when new songs come
    queue.set((q) => ({ songs: [...q.songs.filter((s) => s.state === "waiting" || s.state === "working"), ...fresh] }));
    void navigator.storage?.persist?.().catch(() => false); // ask the browser not to clear the crate by itself
    void this.run();
  }
  /** Forget the songs that have not started. The one being worked on is finished. */
  clear() {
    queue.set((q) => ({ songs: q.songs.filter((s) => s.state === "working") }));
  }

  get active() {
    return this.now !== null;
  }
  /** The deck needs the workers: the background song goes back in line. */
  stepBack() {
    this.now?.stop(new SteppedBack());
  }
  /** Messages from the workers. True when it was for a background song. */
  hear(m: FromWorker): boolean {
    if (m.job < 1_000_000) return false;
    if (this.now?.job === m.job) this.now.hear(m);
    return true;
  }

  private mark(key: number, patch: Partial<Waiting>) {
    queue.set((q) => ({ songs: q.songs.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      for (let s; (s = queue.get().songs.find((x) => x.state === "waiting")); ) {
        if (this.hands.busy()) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        const { key } = s;
        this.mark(key, { state: "working", text: "Reading the file", progress: null });
        try {
          this.mark(key, { state: "done", text: await this.one(key, this.files.get(key)!), progress: null });
          this.files.delete(key);
        } catch (e) {
          if (e instanceof SteppedBack) this.mark(key, { state: "waiting", text: "Waiting for the deck", progress: null });
          else {
            this.mark(key, { state: "failed", text: (e as Error).message, progress: null });
            this.files.delete(key);
          }
        } finally {
          this.now = null;
          queue.set({ gpu: false });
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async one(key: number, file: File): Promise<string> {
    if (!isSong(file)) throw new Error("Not an audio file.");
    if (file.size > 250 * 1024 * 1024) throw new Error("Over 250 MB.");
    const data = await file.arrayBuffer(), id = await hashFile(data), tags = readTags(data), known = await getSong(id).catch(() => undefined);
    await keepOriginal(id, file);
    if (known?.audio) {
      tendDrive();
      return "Already in the crate";
    }
    const buffer = await this.hands.decode(data).catch(() => {
      throw new Error("This browser cannot read the file.");
    });
    if (buffer.duration > 600) throw new Error("Longer than 10 minutes.");
    if (buffer.duration < 8) throw new Error("Under 8 seconds.");
    const n = buffer.length, space = await navigator.storage.estimate();
    // older songs are never cleared for newer ones here: whoever adds many wants to keep them all
    if ((space.quota ?? Infinity) - (space.usage ?? 0) < n * 16 * 1.1) throw new Error("The browser has no room for more songs.");

    const left = buffer.getChannelData(0).slice(), right = buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0).slice();
    const layers = STEMS.map((): Pcm => [new Int16Array(n), new Int16Array(n)]);
    const { analysis, levels } = await this.work(key, left, right, layers).catch((e) => {
      if (!(e instanceof SteppedBack)) countSong(tags, false);
      throw e;
    });
    window.mohakTrack?.("split");
    countSong(tags, true, analysis.grid.bpm, analysis.key.camelot);
    this.mark(key, { text: "Putting it in the crate", progress: null });
    const [artist, title] = nameOf(file.name);
    await putSong({ id, title: tags.title ?? title, artist: tags.title ? (tags.artist ?? artist) : artist, fileName: file.name, added: Date.now(), analysis, levels, corrections: known?.corrections ?? {}, cue: known?.cue ?? 0, audio: false, ...(known?.dna ? { dna: known.dna } : {}) });
    if (!(await saveAudio(id, async (k) => layers[k]))) {
      this.hands.saved(id);
      throw new Error("Analysed, but there was no room for its sound.");
    }
    await updateSong(id, { audio: true });
    this.hands.saved(id);
    return `${Math.round(analysis.grid.bpm)} BPM, ${analysis.key.camelot}`;
  }

  private work(key: number, left: Float32Array, right: Float32Array, layers: Pcm[]) {
    return new Promise<{ analysis: Analysis; levels: BarLevels }>((ok, no) => {
      if (this.hands.busy()) return no(new SteppedBack());
      const job = ++this.number, modelBase = this.hands.models();
      const hear = (m: FromWorker) => {
        if (m.type === "device") queue.set({ gpu: m.device.kind === "gpu" });
        else if (m.type === "stage") this.mark(key, { text: m.text, progress: null });
        else if (m.type === "block") {
          STEMS.forEach((s, k) => m.pcm[s].forEach((x, c) => layers[k][c].set(x.subarray(0, Math.max(0, layers[k][c].length - m.at)), m.at)));
          this.mark(key, { text: "Splitting", progress: m.done / m.total });
        } else if (m.type === "layers") {
          queue.set({ gpu: false });
          this.mark(key, { text: "Listening for beats and sections", progress: null });
          this.hands.listener({ type: "analyse", job, stems: m.stems, relief: false, modelBase }, STEMS.map((s: Stem) => m.stems[s].buffer));
        } else if (m.type === "result") ok({ analysis: m.analysis, levels: m.levels });
        else if (m.type === "failed") no(new Error(m.message));
      };
      this.now = { job, hear, stop: no };
      this.hands.splitter({ type: "split", job, left, right, modelBase }, [left.buffer, right.buffer]);
    });
  }
}

/** Every file in what was dropped, folders included, in the order of their names. */
export async function filesIn(items: DataTransfer): Promise<File[]> {
  const entries = Array.from(items.items ?? [], (i) => i.webkitGetAsEntry?.() ?? null).filter((e): e is FileSystemEntry => !!e);
  if (!entries.some((e) => e.isDirectory)) return Array.from(items.files);
  const out: File[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) {
      const f = await new Promise<File | null>((ok) => (e as FileSystemFileEntry).file(ok, () => ok(null)));
      if (f && isSong(f)) out.push(f);
      return;
    }
    const reader = (e as FileSystemDirectoryEntry).createReader();
    for (;;) { // a folder is handed over in portions
      const part = await new Promise<FileSystemEntry[]>((ok) => reader.readEntries(ok, () => ok([])));
      if (!part.length) break;
      for (const x of part.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) await walk(x);
    }
  };
  for (const e of entries) await walk(e);
  return out;
}
