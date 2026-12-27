import type { KeyEstimate } from "../engine/types.ts";

export type Relation = "same" | "adjacent" | "relative" | "far";

export interface KeyRelation {
  relation: Relation;
  a: string; b: string;            // Camelot codes as they sound, B after its shift
  sharedNotes: number;             // of the seven in each scale
  cents: number;                   // what is left of B's shift after the nearest semitone
  confidence: number;              // the weaker of the two key estimates
  line: string;                    // for the display
}

type Key = Pick<KeyEstimate, "tonic" | "mode">;

const mod12 = (n: number): number => ((n % 12) + 12) % 12;
/** A minor key has the notes of the major key three semitones up. */
const relativeMajor = ({ tonic, mode }: Key): number => mod12(tonic + (mode === "minor" ? 3 : 0));

/** Position on the wheel, 1 to 12. One step is a fifth, which is seven semitones. C major and A minor sit at 8. */
const wheel = (key: Key): number => mod12(relativeMajor(key) * 7 + 7) + 1;
export const camelotCode = (key: Key): string => `${wheel(key)}${key.mode === "minor" ? "A" : "B"}`;

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
function notesShared(a: Key, b: Key): number {
  const scale = new Set(MAJOR_SCALE.map((n) => mod12(relativeMajor(a) + n)));
  return MAJOR_SCALE.filter((n) => scale.has(mod12(relativeMajor(b) + n))).length;
}

/** Without key lock a deck is a tape machine: speed and pitch move together, twelve semitones per doubling. */
export const semitonesAt = (ratio: number): number => 12 * Math.log2(ratio);

const signed = (n: number, digits: number): string => (n < 0 ? "-" : "+") + Math.abs(n).toFixed(digits);

/**
 * How B's key sits against A's once B is shifted by `semitones`, which need not be whole.
 * The key is judged at the nearest semitone and the rest is reported as cents.
 */
export function keyRelation(a: KeyEstimate, b: KeyEstimate, semitones = 0): KeyRelation {
  const nearest = Math.round(semitones);
  const heard: Key = { tonic: mod12(b.tonic + nearest), mode: b.mode };
  const steps = Math.abs(wheel(a) - wheel(heard));
  const apart = Math.min(steps, 12 - steps);
  const relation: Relation = apart === 0 ? (a.mode === heard.mode ? "same" : "relative")
    : apart === 1 && a.mode === heard.mode ? "adjacent" : "far";
  const sharedNotes = notesShared(a, heard);
  const cents = Math.round((semitones - nearest) * 100);
  const from = camelotCode(a), to = camelotCode(heard);
  const words = { same: "SAME KEY", adjacent: "ONE STEP ON THE WHEEL", relative: "RELATIVE KEY", far: "FAR" }[relation];
  const line = [`${from} / ${to}`, words, `${sharedNotes} OF 7 NOTES SHARED`, ...(cents ? [`${signed(cents, 0)} CENTS`] : [])].join(" · ");
  return { relation, a: from, b: to, sharedNotes, cents, confidence: Math.min(a.confidence, b.confidence), line };
}

/** What a tempo change does to a key when key lock is off. */
export function keyWithoutLock(key: KeyEstimate, ratio: number): { semitones: number; camelot: string; line: string } {
  const semitones = semitonesAt(ratio);
  const camelot = camelotCode({ tonic: mod12(key.tonic + Math.round(semitones)), mode: key.mode });
  const line = `KEY LOCK OFF · ${signed((ratio - 1) * 100, 1)}% TEMPO IS ${signed(semitones, 2)} SEMITONES · ${camelotCode(key)} PLAYS AS ${camelot}`;
  return { semitones, camelot, line };
}
