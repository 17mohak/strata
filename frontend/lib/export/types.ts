import type { Analysis } from "../engine/types.ts";

export interface ExportSong {
  title: string; artist: string;
  fileName: string;                // "song.wav"
  filePath?: string;               // absolute path if known, e.g. "C:/Music/song.wav"
  sampleRate: number;
  analysis: Analysis;
}

/** Bytes a Blob accepts under every recent TypeScript, which tells ArrayBuffer and SharedArrayBuffer views apart. */
export type Bytes = Uint8Array<ArrayBuffer>;
