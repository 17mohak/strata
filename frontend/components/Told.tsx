"use client";
import { controls } from "@/lib/state/deck";
import { drive } from "@/lib/state/drive";
import { sound } from "@/lib/state/sound";
import { useStore } from "@/lib/state/store";
import { setTitles, titles } from "@/lib/state/titles";

/** Where the sound stays and that the title is seen, with the switch. Shown wherever a song can be added, before anything is sent. */
export function Told() {
  const on = useStore(titles, (s) => s.on), room = useStore(sound, (s) => s.limit > 0), mine = useStore(drive, (s) => s.email !== null);
  const kept = mine ? "Google Drive" : room ? "account" : null;
  return (
    <span className="told">
      Split right here on your device. {on ? (kept ? `It\u2019s saved to your ${kept} too, and I get to see the title. ` : "I get to see the title, never the sound. ") : kept ? `It\u2019s saved to your ${kept} too. ` : "The title stays here too. "}
      <button type="button" onClick={() => {
        controls.sound("detent");
        setTitles(!on);
      }}>{on ? "Turn off" : "Share titles"}</button>
    </span>
  );
}
