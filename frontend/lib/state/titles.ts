/**
 * Counting which songs are split, for the owner's own dashboard. Title and artist as the file's tags give them, tempo, key and
 * whether it worked. Never the sound, the file name, an email address or an account: /privacy promises that, so a change
 * here has to be a change there. Songs that come from someone's Google Drive must never be counted, see docs/GOOGLE_BRANDING.md.
 */
import { Store } from "./store.ts";
import type { Tags } from "./tags.ts";

const OFF = "strata-titles", AT = process.env.NEXT_PUBLIC_SONGS_URL ?? "https://api.mohak.codes/strata/song";
/** `on` until the person says otherwise. A browser that asks sites not to share (Global Privacy Control) starts with it off. */
export const titles = new Store<{ on: boolean }>({ on: false });

type Asking = Navigator & { globalPrivacyControl?: boolean };
export function startTitles() {
  try {
    const said = localStorage.getItem(OFF);
    titles.set({ on: said ? said === "on" : !(navigator as Asking).globalPrivacyControl });
  } catch {} // no storage, so an answer could not be remembered: then nothing is counted
}
export function setTitles(on: boolean) {
  titles.set({ on });
  try {
    localStorage.setItem(OFF, on ? "on" : "off");
  } catch {}
}

/** What is sent for one song. A file without a title is only counted. */
export const report = (tags: Tags, worked: boolean, bpm?: number, camelot?: string) => {
  const short = (s = "") => s.trim().slice(0, 160).trim(), title = short(tags.title);
  return title ? { title, artist: short(tags.artist), worked, ...(bpm ? { bpm: Math.round(bpm) } : {}), ...(camelot ? { camelot } : {}) } : { worked };
};

export function countSong(tags: Tags, worked: boolean, bpm?: number, camelot?: string) {
  // the public site only: copies of this code and tests are nobody's visitors
  if (!titles.get().on || (!process.env.NEXT_PUBLIC_SONGS_URL && (location.hostname !== "strata.mohak.codes" || navigator.webdriver))) return;
  void fetch(AT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(report(tags, worked, bpm, camelot)), keepalive: true, credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => {});
}
