export const STEMS = ["drums", "bass", "other", "vocals"] as const;
export type Stem = (typeof STEMS)[number];

/** Interleaving-free stereo audio at 44.1 kHz. */
export type Stereo = [Float32Array, Float32Array];
export type StemAudio = Record<Stem, Stereo>;

export const SAMPLE_RATE = 44100;

/** The only thing the engine asks of a neural runtime. onnxruntime-web and -node both satisfy it. */
export interface Model {
  run(inputs: Record<string, { data: Float32Array; dims: number[] }>): Promise<Record<string, Float32Array>>;
}

export type SectionLabel =
  | "intro" | "verse" | "build" | "drop" | "breakdown" | "chorus" | "bridge" | "outro" | "inst" | "solo";

export interface Section {
  start: number;
  end: number;
  /** 0-based bar index of the start on the grid */
  bar: number;
  label: SectionLabel;
  /** probability the model gave this label, averaged over the section */
  confidence: number;
}

export interface Grid {
  /** seconds */
  beats: number[];
  /** index into `beats` of every downbeat */
  downbeats: number[];
  beatsPerBar: number;
  bpm: number;
  /** true when one tempo fits the whole song to within a few milliseconds */
  steady: boolean;
  /** mean beat activation at the chosen beats, 0..1 */
  confidence: number;
}

export interface KeyEstimate {
  tonic: number;
  mode: "major" | "minor";
  name: string;
  camelot: string;
  confidence: number;
  /** next best guess, shown when confidence is low */
  runnerUp: { name: string; camelot: string };
}

export interface Chord {
  start: number;
  end: number;
  label: string;
  confidence: number;
}

export type EventKind = "drop" | "vocal-in" | "breakdown" | "stem-in" | "stem-out";

export interface SongEvent {
  kind: EventKind;
  time: number;
  bar: number;
  /** drops and vocal entries are numbered in order */
  index?: number;
  stems: Stem[];
  /** measured facts that the WHY IT HITS templates are filled from */
  facts: {
    /** bars the bass and drums were quiet before this moment */
    lowEndGoneBars?: number;
    bassGoneBars?: number;
    drumsGoneBars?: number;
    vocalsGoneBars?: number;
    /** level change of the whole mix across the moment, dB */
    liftDb?: number;
  };
  confidence: number;
}

export interface Analysis {
  version: number;
  duration: number;
  grid: Grid;
  sections: Section[];
  style: { edm: number; pop: number };
  key: KeyEstimate;
  chords: Chord[];
  events: SongEvent[];
  relief: Relief;
}

/** What the screens draw: per-stem loudness and a coarse spectral relief, one column per 1/`rate` s. */
export interface Relief {
  rate: number;
  columns: number;
  bands: number;
  /** [stem][column], 0..1 against the loudest stem peak */
  level: Record<Stem, Float32Array>;
  /** [stem][column * bands + band], 0..1 */
  bandLevel: Record<Stem, Uint8Array>;
}
