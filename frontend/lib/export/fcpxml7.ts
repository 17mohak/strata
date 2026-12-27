/**
 * Final Cut Pro 7 XML (xmeml version 5), the form Premiere Pro imports. Not .fcpxml, which Premiere does not read.
 * Elements: https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/FinalCutPro_XML/Elements/Elements.html
 */
import { barLabel, frameMarkers } from "./cues.ts";
import { fileUrl } from "./fileUrl.ts";
import { formatTimecode, frameAt, framesIn, RATES } from "./timecode.ts";
import type { Fps } from "./timecode.ts";
import type { ExportSong } from "./types.ts";
import { element, XML_PROLOGUE } from "./xml.ts";

export interface Fcp7Options {
  fps: Fps;
  /** Frame size of the sequence. The song has none, so this only decides what an empty timeline looks like. */
  width?: number; height?: number;
  bitDepth?: number;               // of the source file, 16 unless told otherwise
}

const text = (name: string, value: string | number): string => element(name, {}, value);
const group = (name: string, ...children: string[]): string => element(name, {}, children);

export function fcp7Xml(song: ExportSong, { fps, width = 1920, height = 1080, bitDepth = 16 }: Fcp7Options): string {
  const { timebase, ntsc } = RATES[fps];
  const rate = group("rate", text("timebase", timebase), text("ntsc", ntsc ? "TRUE" : "FALSE"));
  // Whole frames only: an out point past the end of the file would not be valid.
  const frames = Math.max(1, Math.floor(framesIn(song.analysis.duration, fps)));
  const name = [song.artist, song.title].filter(Boolean).join(" - ") || song.fileName;
  // Apple's reference allows drop-frame display only at a timebase of 30, so 59.94 stays non-drop here.
  const drop = fps === 29.97;

  const audioFormat = group("samplecharacteristics", text("depth", bitDepth), text("samplerate", song.sampleRate));
  const file = element("file", { id: "file-1" }, [
    text("name", song.fileName),
    ...(song.filePath ? [text("pathurl", fileUrl(song.filePath))] : []),
    rate,
    text("duration", frames),
    group("media", group("audio", audioFormat, text("channelcount", 2))),
  ]);

  // Stereo is two linked mono clips, one per source channel.
  const clip = (channel: 1 | 2): string => group("track",
    element("clipitem", { id: `clipitem-${channel}` }, [
      text("name", song.title || song.fileName),
      text("duration", frames),
      rate,
      text("start", 0), text("end", frames),
      text("in", 0), text("out", frames),
      channel === 1 ? file : element("file", { id: "file-1" }),
      group("sourcetrack", text("mediatype", "audio"), text("trackindex", channel)),
      ...[1, 2].map((other) => group("link",
        text("linkclipref", `clipitem-${other}`), text("mediatype", "audio"),
        text("trackindex", other), text("clipindex", 1), text("groupindex", 1))),
    ]),
    text("outputchannelindex", channel));

  const markers = frameMarkers(song.analysis, (t) => Math.min(frames - 1, Math.max(0, frameAt(t, fps)))).map((m) =>
    group("marker",
      text("name", [...m.heads, barLabel(m.bar)].join(" · ")),
      text("comment", ""),
      // -1 is the format's "not set", which leaves a point instead of a range.
      text("in", m.frame), text("out", -1)));

  return `${XML_PROLOGUE}<!DOCTYPE xmeml>\n` + element("xmeml", { version: 5 }, [
    element("sequence", { id: "sequence-1" }, [
      text("name", name),
      text("duration", frames),
      rate,
      group("timecode", rate, text("string", formatTimecode(0, fps, drop)), text("frame", 0),
        text("displayformat", drop ? "DF" : "NDF")),
      group("media",
        group("video",
          group("format", group("samplecharacteristics", rate, text("width", width), text("height", height),
            text("pixelaspectratio", "square"))),
          element("track")),
        group("audio",
          group("format", audioFormat),
          group("outputs", ...[1, 2].map((channel) => group("group",
            text("index", channel), text("numchannels", 1), text("downmix", 0),
            group("channel", text("index", channel))))),
          clip(1), clip(2))),
      ...markers,
    ]),
  ]) + "\n";
}
