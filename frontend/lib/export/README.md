# Export

Beat grids, cues and markers for DJ and video software, plus WAV, ZIP and share links. No dependencies.

```
node --test "frontend/lib/export/**/*.test.ts"
```

| Module | Makes |
| --- | --- |
| `rekordbox.ts` | `rekordboxXml(songs)`: beat grid, hot cues, memory cues, one playlist named STRATA |
| `fcpxml7.ts` | `fcp7Xml(song, { fps })`: a sequence with the song and its markers, for Premiere Pro |
| `resolveEdl.ts` | `resolveEdl(song, { fps, startTimecode, dropFrame })`: timeline markers for DaVinci Resolve |
| `wav.ts` | `encodeWav(channels, sampleRate, options)`, `barsToSamples(grid, startBar, endBar, sampleRate)` |
| `zip.ts` | `zip(entries)`, used as `new Blob([...zip(entries)])` |
| `shareLink.ts` | `encodeShare(song)` and `decodeShare(fragment)` |

## What each program imports

Read on 27 December 2026. **None of these imports has been run.** "Documented" means the linked page says so.

### rekordbox 6 and 7

| | |
| --- | --- |
| Format | rekordbox XML |
| Carries | Beat grid (`TEMPO`), hot cues (`Num` 0 and up), memory cues (`Num` -1). Documented in the [format list][rb-xml]. |
| Set the file | Preferences > Advanced > Database > rekordbox xml > Imported Library |
| Show the library | Preferences > View > Layout > Media Browser > rekordbox xml |
| Import | Open rekordbox xml in the tree. Drag tracks from All Tracks to Collection, or a playlist to Playlists. |
| Documented in | [7.3.0 manual][rb7] p. 19 and 46, [6.1.1 manual][rb6] p. 19 and 36 |

- **The path decides whether the track opens.** A web page never learns the folder of a file. Without `filePath` the
  XML names only the file, and rekordbox lists a track it cannot find.
- **Tracks already in the collection.** One [bug report][rb-known] measured on 7.3.0 says that importing a playlist leaves
  the cues of such tracks alone, that Import To Collection on the tracks adds them, and that the beat grid of an
  existing track is never replaced. The manual does not say. Test with a track that is not in the collection yet.
- **More than ten sections.** The manual gives ten memory cues per track (7.3.0, p. 98). Every section is written.
  UNVERIFIED what rekordbox does with the eleventh.
- **Decimals.** `Bpm` is written with up to four. UNVERIFIED that rekordbox keeps more than two.

### Premiere Pro

| | |
| --- | --- |
| Format | Final Cut Pro 7 XML (`.xml`). Adobe lists "FCP XML" under [supported project formats][pr-formats]. |
| Not | `.fcpxml` from Final Cut Pro X. [Adobe][pr-fcpx]: Premiere "cannot directly import" it. |
| Import | File > Import, then pick the `.xml` ([Adobe][pr-fcpx]) |
| Markers | They arrive on the imported sequence, not on one that is already open ([Adobe staff answer][pr-markers], 2014) |
| Versions | Adobe's pages name none. They were last updated on 30 September and 2 April 2026. |

- UNVERIFIED: that a current version still brings in sequence markers. The staff answer is about Premiere Pro CC 2014.
- UNVERIFIED: that Premiere finds the audio from `C:/…` without asking. If the clip is offline, use Link Media.
- The structure follows [Apple's reference][fcp7]. The files were checked against Apple's published version 5 DTD.

### DaVinci Resolve

| | |
| --- | --- |
| Format | EDL with marker comments |
| Import | In the Media Pool, right-click the timeline > Timelines > Import > Timeline Markers from EDL |
| Line format | Sample posted by a [Blackmagic Design employee][dr-format]. A [marker file exported by Resolve][dr-export] has the same lines. |
| Versions | Not stated in either. The [18.6 manual][dr-manual] documents the matching export, Timeline Markers to EDL. |

- Frame rate, start timecode and the drop frame setting must equal those of the timeline. Markers land off otherwise.
- The import menu item is confirmed by users of the format ([one guide][dr-import]), not by a manual page found here.
- The file is plain ASCII, so markers read `DROP 1 - BAR 33`. The text encoding Resolve expects is not documented.
- UNVERIFIED: `FCM: DROP FRAME` with a 59.94 timeline.
- Resolve also imports Final Cut Pro 7 XML through File > Import Timeline ([18.6 manual][dr-timeline]). That page says
  nothing about markers, so the EDL is the route used here.

## Limits

- WAV and ZIP stop at 4 GB and say so with a `RangeError`. ZIP64 is not written.
- 24-bit files use the plain PCM header. Cue labels are UTF-8, which the WAV format neither requires nor forbids.
- A share link holds beats, sections, chords, key and events. It holds no audio and no drawing data.
- `decodeShare` returns checked data, but titles are still written by strangers. Render them as text, never as HTML.

[rb-xml]: https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf
[rb7]: https://cdn.rekordbox.com/files/20261125175011/rekordbox7.3.0_manual_EN.pdf
[rb6]: https://cdn.rekordbox.com/files/20200923164354/rekordbox6.1.1_manual_EN.pdf
[rb-known]: https://github.com/laker-93/subbox-app/issues/352
[pr-formats]: https://helpx.adobe.com/premiere/desktop/organize-media/import-files/supported-file-formats.html
[pr-fcpx]: https://helpx.adobe.com/premiere/desktop/organize-media/import-files/migrate-from-final-cut-pro-x.html
[pr-markers]: https://community.adobe.com/t5/premiere-pro-discussions/premiere-markers-export-and-import-roundtrip-via-fcp-xml-not-working/m-p/6408568
[fcp7]: https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/FinalCutPro_XML/Elements/Elements.html
[dr-format]: https://forum.blackmagicdesign.com/viewtopic.php?p=752663
[dr-export]: https://github.com/shellshape/chapterize
[dr-manual]: https://www.steakunderwater.com/VFXPedia/__man/Resolve18-6/DaVinciResolve18_Manual_files/part4009.htm
[dr-timeline]: https://www.steakunderwater.com/VFXPedia/__man/Resolve18-6/DaVinciResolve18_Manual_files/part1375.htm
[dr-import]: https://earwig.io/field-notes/davinci-resolve-markers
