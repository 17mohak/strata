/**
 * Everything the device says about music. Dry label first; the friendly line only when WHY IT HITS
 * is on. Both are templates over measured facts. No fact, no sentence.
 */
import type { SectionLabel, SongEvent, Stem } from "./engine/types.ts";

const NAME: Record<Stem, string> = { vocals: "voice", other: "melody", bass: "bass", drums: "drums" };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const list = (s: Stem[]) => {
  const n = s.map((x) => NAME[x]);
  return n.length < 2 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
};
const plural = (s: Stem[]) => s.length > 1 || s[0] === "drums";
const bars = (n: number) => `${n} bar${n === 1 ? "" : "s"}`;

/**
 * What a section is called wherever one is shown. The network calls every loud part of a dance track a drop, eight of them in Running Free.
 * Everywhere else here a drop is the moment when the bass or the drums come in, so the part goes by another name.
 */
export const sectionName = (label: SectionLabel): string => (label === "drop" ? "main" : label);

export function padLabel(e: SongEvent): [string, string] {
  const bar = `BAR ${e.bar + 1}`;
  if (e.kind === "drop") return [`DROP ${e.index}`, bar];
  if (e.kind === "vocal-in") return [`VOCAL ${e.index}`, bar];
  if (e.kind === "breakdown") return ["BREAK", bar];
  return [`${NAME[e.stems[0]].toUpperCase()} ${e.kind === "stem-in" ? "IN" : "OUT"}`, bar];
}

export function dryLine(e: SongEvent): string {
  const at = `BAR ${e.bar + 1}`, lift = e.facts.liftDb ?? 0;
  switch (e.kind) {
    case "drop":
      if (e.stems.length) return `DROP ${e.index} · ${at}. ${cap(list(e.stems))} ${plural(e.stems) ? "enter" : "enters"}.`;
      return `DROP ${e.index} · ${at}.${lift >= 1 ? ` Level up ${lift.toFixed(1)} dB.` : ""}`;
    case "vocal-in":
      return `VOCAL ${e.index} · ${at}. ${e.facts.vocalsGoneBars ? `Voice returns after ${bars(e.facts.vocalsGoneBars)}.` : "Voice enters."}`;
    case "breakdown":
      return `BREAKDOWN · ${at}.${e.stems.length ? ` ${cap(list(e.stems))} ${plural(e.stems) ? "leave" : "leaves"}.` : ""}`;
    default:
      return `${at}. ${cap(list(e.stems))} ${e.kind === "stem-in" ? (plural(e.stems) ? "enter" : "enters") : plural(e.stems) ? "leave" : "leaves"}.`;
  }
}

export function whyLine(e: SongEvent): string | null {
  const f = e.facts;
  if (e.kind === "drop") {
    if (f.lowEndGoneBars) return `Here's the drop: no bass and no drums for ${bars(f.lowEndGoneBars)}, then both at once.`;
    if (f.bassGoneBars) return `Here's the drop: the bass was gone for ${bars(f.bassGoneBars)}.`;
    if (f.drumsGoneBars) return `Here's the drop: the drums sat out ${bars(f.drumsGoneBars)}.`;
    if ((f.liftDb ?? 0) >= 3) return `Here's the drop: the whole song just got ${f.liftDb!.toFixed(0)} dB louder.`;
    return null;
  }
  if (e.kind === "vocal-in" && f.vocalsGoneBars) return `The voice is back. You haven't heard it for ${bars(f.vocalsGoneBars)}.`;
  if (e.kind === "breakdown" && f.lowEndGoneBars) return `The floor falls away: no bass or drums for ${bars(f.lowEndGoneBars)}.`;
  return null;
}

export const clock = (t: number) => {
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};
