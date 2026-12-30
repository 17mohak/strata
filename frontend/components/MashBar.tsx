"use client";
import { controls, deck } from "@/lib/state/deck";
import { canSend, chosen, end, film, mash, send, swap } from "@/lib/state/mash";
import { stack } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { FlipKey } from "./FlipKey";

/** Trade the two songs. Only where the beat's song has a singer of its own. */
export function SwapKey({ className }: { className: string }) {
  const ok = useStore(mash, (s) => !!chosen(s, "beat")?.voice && !!chosen(s, "voice")?.beat);
  return <button type="button" className={className} disabled={!ok} title={ok ? "The two songs trade places" : "The beat's song has no singer"} onClick={() => {
    controls.sound("press");
    deck.set({ drawer: false });
    void swap();
  }}>SWAP</button>;
}

/** Makes the clip, and then hands it on. */
export function VideoKey({ className }: { className: string }) {
  const clip = useStore(mash, (s) => s.clip), on = useStore(mash, (s) => s.stage === "on"), file = clip?.file;
  return <button type="button" className={className} disabled={!on || (!!clip && !file)} onClick={() => {
    controls.sound("press");
    void (file ? send(file) : film());
  }}>{file ? (canSend(file) ? "SEND VIDEO" : "SAVE AGAIN") : clip ? `VIDEO ${Math.round(clip.done * 100)}%` : "SAVE VIDEO"}</button>;
}

/** On the glass while a mashup plays: whose voice, whose beat, and the two things to do next. */
export function MashBar() {
  const voice = useStore(mash, (s) => chosen(s, "voice")?.title), beat = useStore(mash, (s) => chosen(s, "beat")?.title), stage = useStore(mash, (s) => s.stage), coming = useStore(stack, (s) => (s.work?.progress ? Math.round(s.work.progress * 100) : null));
  if (stage === "off" || stage === "loading") return null;
  return (
    <div className={`readout mashbar ${stage}`}>
      <p><span>VOICE <b>{voice}</b></span><span>BEAT <b>{beat}</b>{coming !== null && <i title="How much of the beat is ready">{coming}%</i>}</span></p>
      <div>
        <FlipKey short />
        <SwapKey className="flatkey" />
        <VideoKey className="flatkey" />
        <button type="button" className="flatkey" aria-label="Take the beat off" title="Back to the song by itself" onClick={() => {
          controls.sound("slide");
          end();
        }}>OFF</button>
      </div>
    </div>
  );
}
