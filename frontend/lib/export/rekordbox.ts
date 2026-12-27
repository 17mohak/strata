/**
 * rekordbox collection XML, read by the "rekordbox xml" library in rekordbox 6 and 7.
 * Element and attribute meanings: https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf
 */
import type { Grid } from "../engine/types.ts";
import { cueName, eventCues, sectionCues } from "./cues.ts";
import type { Cue } from "./cues.ts";
import { fileUrl } from "./fileUrl.ts";
import type { ExportSong } from "./types.ts";
import { element, XML_PROLOGUE } from "./xml.ts";

/** rekordbox 6 has eight hot cue slots per track: https://cdn.rekordbox.com/files/20200923164354/rekordbox6.1.1_manual_EN.pdf p. 82 */
const HOT_CUES = 8;
const PLAYLIST = "STRATA";

export interface TempoNode {
  time: number;                    // Inizio, seconds
  bpm: number;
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
 * TEMPO nodes that keep every beat within `tolerance` seconds of the grid. A steady grid is one tempo by definition.
 * Otherwise each node anchors on a real beat and runs as far as some single tempo still reaches every beat.
 * Any grid also gets a new node where a short or long bar moves the downbeat, since a node counts bars evenly.
 */
export function tempoNodes(grid: Grid, tolerance = 0.005): TempoNode[] {
  const { beats, downbeats, beatsPerBar, bpm, steady } = grid;
  if (beats.length < 2) return [{ time: beats[0] ?? 0, bpm, beatInBar: 1 }];
  const breaks = new Set(downbeats.filter((d, i) => i > 0 && (d - downbeats[i - 1]) % beatsPerBar !== 0));

  const nodes: TempoNode[] = [];
  let from = 0;
  while (from < beats.length) {
    // The range of beat lengths that still explains every beat since the anchor narrows with each beat.
    let shortest = 0, longest = Infinity, to = from + 1;
    for (; to < beats.length && !breaks.has(to); to++) {
      const steps = to - from, span = beats[to] - beats[from];
      if (!steady) {
        const low = Math.max(shortest, (span - tolerance) / steps), high = Math.min(longest, (span + tolerance) / steps);
        if (low > high) break;
        [shortest, longest] = [low, high];
      }
    }
    if (to - from < 2) {
      // A lone beat has no tempo of its own, so it takes the distance to its neighbour.
      const gap = to < beats.length ? beats[to] - beats[from] : beats[from] - beats[from - 1];
      nodes.push({ time: beats[from], bpm: 60 / gap, beatInBar: beatInBar(grid, from) });
    } else {
      const fit = fitTempo(beats, from, to);
      const period = steady ? fit.period : Math.min(longest, Math.max(shortest, fit.period));
      // rekordbox has no time before zero, so a grid that starts there is moved on by whole beats.
      const start = steady ? fit.start : beats[from];
      const lead = Math.max(0, Math.ceil(-start / period - 1e-9));
      nodes.push({ time: Math.max(0, start + lead * period), bpm: 60 / period, beatInBar: beatInBar(grid, from + lead) });
    }
    from = to;
  }
  return nodes;
}

const seconds = (t: number): string => Math.max(0, t).toFixed(3);

/** UNVERIFIED: whether rekordbox keeps more than two decimals. At two, 128 BPM drifts up to 12 ms over 5 minutes. */
const tempo = (bpm: number): string => bpm.toFixed(4).replace(/(\.\d\d)(\d*?)0+$/, "$1$2");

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
      Inizio: seconds(n.time), Bpm: tempo(n.bpm), Metro: `${grid.beatsPerBar}/4`, Battito: n.beatInBar,
    })),
    ...eventCues(analysis).slice(0, HOT_CUES).map(mark),
    // UNVERIFIED: what rekordbox does past ten memory cues, the limit its manual gives for one track.
    ...sectionCues(analysis).map((cue) => mark(cue, -1)),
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
