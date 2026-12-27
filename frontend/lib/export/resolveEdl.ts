/**
 * Timeline markers for DaVinci Resolve, as the EDL behind Timelines > Import > Timeline Markers from EDL.
 * The event and comment lines follow the sample a Blackmagic Design employee posted:
 * https://forum.blackmagicdesign.com/viewtopic.php?p=752663
 */
import { barLabel, frameMarkers } from "./cues.ts";
import type { CueKind } from "./cues.ts";
import { canDrop, formatTimecode, frameAt, parseTimecode } from "./timecode.ts";
import type { Fps } from "./timecode.ts";
import type { ExportSong } from "./types.ts";

export interface EdlOptions {
  fps: Fps;
  /** Must equal the timeline's own start, or every marker lands off by the difference. */
  startTimecode?: string;
  /** Must equal the timeline's "Use drop frame timecode" setting. On by default where the rate allows it. */
  dropFrame?: boolean;
}

/** Only the three colour names that appear in that sample. */
const COLOUR: Record<CueKind, string> = {
  drop: "ResolveColorCyan", vocal: "ResolveColorGreen", section: "ResolveColorBlue",
};

/** Nothing states which text encoding Resolve expects, so the file stays plain ASCII, where all candidates agree. */
const ascii = (s: string): string => s.normalize("NFKD").replace(/[^\x20-\x7e]|\|/g, "").replace(/ +/g, " ").trim();

export function resolveEdl(song: ExportSong, options: EdlOptions): string {
  const { fps, startTimecode = "01:00:00:00", dropFrame = canDrop(fps) } = options;
  const origin = parseTimecode(startTimecode, fps, dropFrame);
  // The sample writes ":" before the frames even in drop-frame. The FCM line is what says how to count.
  const timecode = (frame: number): string => formatTimecode(origin + frame, fps, dropFrame).replace(";", ":");

  const events = frameMarkers(song.analysis, (t) => Math.max(0, frameAt(t, fps))).map((m, i) => {
    const range = `${timecode(m.frame)} ${timecode(m.frame + 1)}`;
    const name = ascii([...m.heads, barLabel(m.bar)].join(" - "));
    return `${String(i + 1).padStart(3, "0")}  001      V     C        ${range} ${range}\n`
      + ` |C:${COLOUR[m.kind]} |M:${name} |D:1\n`;
  });
  const title = ascii([song.artist, song.title].filter(Boolean).join(" - ")) || "STRATA";
  return [`TITLE: ${title}\nFCM: ${dropFrame ? "DROP FRAME" : "NON-DROP FRAME"}\n`, ...events].join("\n");
}
