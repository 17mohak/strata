/**
 * rekordbox collection XML, read by the "rekordbox xml" library in rekordbox 6 and 7.
 * Element and attribute meanings: https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf
 */
import type { Analysis, Grid } from "../engine/types.ts";
import { cueName, eventCues, sectionCues } from "./cues.ts";
import type { Cue } from "./cues.ts";
import { fileUrl } from "./fileUrl.ts";
import type { ExportSong } from "./types.ts";
import { element, XML_PROLOGUE } from "./xml.ts";

/** rekordbox 6 has eight hot cue slots per track: https://cdn.rekordbox.com/files/20200923164354/rekordbox6.1.1_manual_EN.pdf p. 82 */
const HOT_CUES = 8;
/** rekordbox 7.2.17 stores more, but its deck shows only ten: the first nine and the last (tested, see FEEDBACK.md). */
const MEMORY_CUES = 10;
const PLAYLIST = "STRATA";

export interface TempoNode {
  time: number;                    // Inizio, seconds
  bpm: number;                     // in hundredths, because rekordbox 7.2.17 rounds the rest away
  beatInBar: number;               // Battito, 1 = downbeat
}

/** Position of a beat in its bar, from 1. Beats before the first downbeat count backwards from it. */
function beatInBar({ downbeats, beatsPerBar }: Grid, beat: number): number {
  const anchor = downbeats.findLast((d) => d <= beat) ?? downbeats[0] ?? 0;
  return (((beat - anchor) % beatsPerBar) + beatsPerBar) % beatsPerBar + 1;
}

/** Least-squares line through beats[from..to): one tempo and the offset that shares the error out evenly. */
function fitTempo(beats: number[], from: number, to: number): { start: number; period: number } {
  const n = to - from;
  const middle = (n - 1) / 2;
  let sum = 0, slope = 0, spread = 0;
  for (let k = 0; k < n; k++) {
    sum += beats[from + k];
    slope += (k - middle) * beats[from + k];
    spread += (k - middle) ** 2;
  }
  const period = slope / spread;
  return { start: sum / n - middle * period, period };
}

/**
 * TEMPO nodes that keep every beat within `tolerance` seconds of the grid.
 *
 * Each node anchors on a beat and runs as far as some tempo in hundredths of a BPM still reaches every beat. So a steady
 * song at 128 BPM is one node, and one at 83.4567 BPM starts again whenever the rounding would show.
 * Any grid also gets a new node where a short or long bar moves the downbeat, since a node counts bars evenly.
 */
export function tempoNodes(grid: Grid, tolerance = grid.steady ? 0.003 : 0.005): TempoNode[] {
  const { downbeats, beatsPerBar, bpm, steady } = grid;
  const count = grid.beats.length;
  if (count < 2) return [{ time: grid.beats[0] ?? 0, bpm, beatInBar: 1 }];
  const breaks = new Set(downbeats.filter((d, i) => i > 0 && (d - downbeats[i - 1]) % beatsPerBar !== 0));
  // A steady grid is one straight line by definition, so the scatter of single beats is not followed.
  const line = fitTempo(grid.beats, 0, count);
  const beats = steady ? grid.beats.map((_, i) => line.start + i * line.period) : grid.beats;

  const nodes: TempoNode[] = [];
  let from = 0;
  while (from < count) {
    // The range of tempos that still explains every beat since the anchor narrows with each beat.
    let slowest = 0, fastest = Infinity, to = from + 1;
    for (; to < count && !breaks.has(to); to++) {
      const steps = to - from, span = beats[to] - beats[from];
      const low = Math.max(slowest, Math.ceil(6000 * steps / (span + tolerance)));
      const high = Math.min(fastest, Math.floor(6000 * steps / Math.max(1e-9, span - tolerance)));
      if (low > high) break;
      [slowest, fastest] = [low, high];
    }
    // A lone beat has no tempo of its own, so it takes the distance to its neighbour.
    const alone = to < count ? beats[to] - beats[from] : beats[from] - beats[from - 1];
    const period = to - from < 2 ? alone : fitTempo(beats, from, to).period;
    const rounded = Math.min(fastest, Math.max(slowest, Math.round(6000 / period))) / 100;
    // rekordbox has no time before zero, so a grid that starts there is moved on by whole beats.
    const lead = Math.max(0, Math.ceil(-beats[from] * rounded / 60 - 1e-9));
    nodes.push({ time: Math.max(0, beats[from] + lead * 60 / rounded), bpm: rounded, beatInBar: beatInBar(grid, from + lead) });
    from = to;
  }
  return nodes;
}

/** Names of cues, most useful first. */
const BY_USE = [["DROP", "MAIN"], ["BREAKDOWN"], ["BUILD"], ["VOCAL"]];

/**
 * The memory cues that a deck will show, in time order. When there are more than ten candidates, the most useful stay:
 * drops and main parts, breakdowns, builds, vocal entries that found no hot cue slot, then other sections from the start. A section
 * on the same bar as a hot cue goes first, because the DJ can already jump there.
 */
export function memoryCues(analysis: Analysis): Cue[] {
  const events = eventCues(analysis);
  const covered = new Set(events.slice(0, HOT_CUES).map((c) => c.bar));
  const rank = (cue: Cue): number => {
    const use = BY_USE.findIndex((names) => names.includes(cue.head.split(" ")[0]));
    return (covered.has(cue.bar) ? 10 : 0) + (use < 0 ? BY_USE.length : use);
  };
  const byTime = (a: Cue, b: Cue): number => a.time - b.time;
  const sections = sectionCues(analysis);
  const named = new Set(sections.map((c) => c.bar));
  const extra = events.slice(HOT_CUES).filter((c) => !named.has(c.bar));
  return [...sections, ...extra].sort((a, b) => rank(a) - rank(b) || byTime(a, b)).slice(0, MEMORY_CUES).sort(byTime);
}

const seconds = (t: number): string => Math.max(0, t).toFixed(3);

/** Num picks the hot cue slot, A = 0. -1 makes a memory cue. */
const mark = (cue: Cue, slot: number): string =>
  element("POSITION_MARK", { Name: cueName(cue), Type: 0, Start: seconds(cue.time), Num: slot });

function track(song: ExportSong, id: number): string {
  const { analysis } = song;
  const { grid } = analysis;
  return element("TRACK", {
    TrackID: id,
    Name: song.title,
    Artist: song.artist,
    TotalTime: Math.round(analysis.duration),
    AverageBpm: grid.bpm.toFixed(2),
    SampleRate: song.sampleRate,
    Tonality: analysis.key.name,
    // A page in a browser never learns the folder. rekordbox then lists the track but cannot open the file.
    Location: fileUrl(song.filePath ?? song.fileName),
  }, [
    ...tempoNodes(grid).map((n) => element("TEMPO", {
      Inizio: seconds(n.time), Bpm: n.bpm.toFixed(2), Metro: `${grid.beatsPerBar}/4`, Battito: n.beatInBar,
    })),
    ...eventCues(analysis).slice(0, HOT_CUES).map(mark),
    ...memoryCues(analysis).map((cue) => mark(cue, -1)),
  ]);
}

export function rekordboxXml(songs: ExportSong[]): string {
  return XML_PROLOGUE + element("DJ_PLAYLISTS", { Version: "1.0.0" }, [
    element("PRODUCT", { Name: "Strata", Version: "1.0.0" }),
    element("COLLECTION", { Entries: songs.length }, songs.map((song, i) => track(song, i + 1))),
    element("PLAYLISTS", {}, [
      element("NODE", { Type: 0, Name: "ROOT", Count: 1 }, [
        element("NODE", { Type: 1, Name: PLAYLIST, Entries: songs.length, KeyType: 0 },
          songs.map((_, i) => element("TRACK", { Key: i + 1 }))),
      ]),
    ]),
  ]) + "\n";
}
