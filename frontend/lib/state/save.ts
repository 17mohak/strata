/** Everything that leaves the deck: audio, DJ and editor files, links and the recorded split. */
import { SAMPLE_RATE, STEMS, type Analysis, type Stem } from "../engine/types.ts";
import { fcp7Xml } from "../export/fcpxml7.ts";
import { rekordboxXml } from "../export/rekordbox.ts";
import { resolveEdl } from "../export/resolveEdl.ts";
import { encodeShare } from "../export/shareLink.ts";
import type { Fps } from "../export/timecode.ts";
import type { ExportSong } from "../export/types.ts";
import { barsToSamples, encodeWav } from "../export/wav.ts";
import { safeName, zip, type ZipEntry } from "../export/zip.ts";
import { controls, deck } from "./deck.ts";
import { recordSplit } from "../work/record.ts";

function download(name: string, parts: BlobPart[], type: string) {
  const url = URL.createObjectURL(new Blob(parts, { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const keep = (file: File) => download(file.name, [file], file.type);

const baseName = () => {
  const s = deck.get().song!;
  return safeName([s.artist, s.title].filter(Boolean).join(" - "));
};

export interface StemOptions {
  layers: Stem[];
  /** only the looped bars, cut to the sample so the loop repeats without a seam */
  loopOnly: boolean;
  bitDepth: 16 | 24;
}

export async function saveStems({ layers, loopOnly, bitDepth }: StemOptions) {
  const { analysis, loop, song } = deck.get();
  if (!analysis || !song) return;
  const total = Math.round(song.duration * SAMPLE_RATE);
  const range = loopOnly && loop ? barsToSamples(analysis.grid, loop.bar, loop.bar + loop.bars, SAMPLE_RATE) : { start: 0, end: total };
  range.end = Math.min(range.end, total);
  const where = loopOnly && loop ? ` bars ${loop.bar + 1}-${loop.bar + loop.bars}` : "";
  const entries: ZipEntry[] = [];
  for (const s of layers) {
    const x = await controls.player.read(STEMS.indexOf(s), range.start, range.end);
    entries.push({ name: `${baseName()}${where}/${s}.wav`, parts: encodeWav(x, SAMPLE_RATE, { bitDepth, ...(loopOnly && loop ? { loop: true as const } : {}) }) });
  }
  if (entries.length === 1) return download(`${baseName()} ${layers[0]}${where}.wav`, entries[0].parts, "audio/wav");
  download(`${baseName()} stems${where}.zip`, [...zip(entries)], "application/zip");
}

function exportSong(filePath?: string): ExportSong {
  const { song, analysis } = deck.get();
  const name = song!.fileName ?? `${baseName()}.wav`;
  // A page never learns where a file lives, and rekordbox needs to; the person can type the folder.
  const folder = filePath?.trim().replace(/^"|"$/g, "").replace(/[\\/]+$/, "");
  return { title: song!.title, artist: song!.artist, fileName: name, sampleRate: SAMPLE_RATE, analysis: analysis!, ...(folder ? { filePath: /\.[a-z0-9]{2,4}$/i.test(folder) ? folder : `${folder}/${name}` } : {}) };
}

export function saveRekordbox(folder: string) {
  download(`${baseName()} rekordbox.xml`, [rekordboxXml([exportSong(folder)])], "application/xml");
}
export function savePremiere(fps: Fps) {
  download(`${baseName()} markers.xml`, [fcp7Xml(exportSong(), { fps })], "application/xml");
}
export function saveResolve(fps: Fps, startTimecode: string) {
  download(`${baseName()} markers.edl`, [resolveEdl(exportSong(), { fps, startTimecode })], "text/plain");
}

/**
 * Your answers beside the engine's, for the accuracy gate. Correct a song, listen to it once through, save.
 * `engine/bench/owner.py` scores a folder of these files.
 */
export function saveLabels() {
  const { song, analysis, base } = deck.get();
  if (!song || !analysis || !base) return;
  const pick = (a: Analysis) => ({
    bpm: a.grid.bpm, key: { tonic: a.key.tonic, mode: a.key.mode }, downbeats: a.grid.downbeats.map((i) => Math.round(a.grid.beats[i] * 1e4) / 1e4),
    drops: a.events.filter((e) => e.kind === "drop").map((e) => e.time), sections: a.sections.map((s) => [s.start, s.label]),
  });
  const labels = { strata: "labels-1", title: song.title, artist: song.artist, id: song.id, duration: analysis.duration, engine: base.analysis.version, truth: pick(analysis), estimate: pick(base.analysis) };
  download(`${baseName()} labels.json`, [JSON.stringify(labels)], "application/json");
}

export async function shareLink(): Promise<string> {
  const { song, analysis } = deck.get();
  const code = await encodeShare({ title: song!.title, artist: song!.artist, analysis: analysis! });
  const url = new URL(location.origin + location.pathname);
  if (song!.source === "demo") url.searchParams.set("demo", song!.id);
  url.hash = `s=${code}`;
  return url.href;
}

/** Plays from two bars before the first drop, cracks on the drop, and saves the clip. */
export async function saveSplitVideo(onProgress: (seconds: number) => void) {
  const { blob, type } = await recordSplit(onProgress);
  download(`${baseName()} split.${type.includes("mp4") ? "mp4" : "webm"}`, [blob], type);
}
