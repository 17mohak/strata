import type { Metadata } from "next";
import Link from "next/link";
import { Leaflet } from "@/components/Leaflet";
import { hasGoogle } from "@/lib/state/google";

export const metadata: Metadata = { title: "About Strata", description: "What Strata is and does: a stem deck in the browser that splits a song into drums, bass, vocals and other." };

export default function About() {
  return (
    <Leaflet title="Strata is a stem deck in your browser">
      <p>Drop in a song and Strata splits it into four layers: drums, bass, vocals and everything else. Then you play the layers like a piece of hardware. Fade them, solo them, loop them, scratch them, or lay a second song on top.</p>
      <figure>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/about-deck.jpg" width={1440} height={740} alt="The Strata deck: a song broken into four coloured layers, above a jog wheel, faders and pads" />
      </figure>
      <h2>What it does</h2>
      <ul>
        <li><b>Splits songs on your own computer.</b> Your music is split on your device, not on a server. Titles are counted, without names attached, and you can turn that off.</li>
        <li><b>Listens.</b> It finds the beat, the sections, the drops, the key and the chords, and marks them so that you can jump to them.</li>
        <li><b>Finds what goes together.</b> It suggests songs that mix well, and shows where two songs get in each other&rsquo;s way.</li>
        <li><b>Hands your work on.</b> Save the layers as WAV files, or take cue points and markers to DJ and video software.</li>
      </ul>
      <h2>Do I need an account?</h2>
      <p>No. Everything on the deck works without one. An account lets your song list, your corrections and your cue points follow you to your other devices, and your phone becomes a deck for the songs you split on your computer.</p>
      <h2>Signing in with Google</h2>
      {hasGoogle
        ? <p>You can sign in with your Google account and, if you allow it, Strata keeps your songs in a Strata folder in your own Google Drive, so that they play on your other devices. It only sees the files it made there, never the rest of your Drive. The <Link href="/privacy">privacy policy</Link> says exactly what is used and why.</p>
        : <p>This is being prepared and is not switched on yet. It will let you sign in with your Google account and, if you allow it, keep your songs in a Strata folder in your own Google Drive. Strata will only be able to see files it made itself or that you picked for it, never the rest of your Drive. The <Link href="/privacy">privacy policy</Link> says exactly what is used and why.</p>}
      <h2>Who makes it</h2>
      <p>Strata is made by <a href="https://mohak.codes">Mohak Mandwani</a>. It is free, and its <a href="https://github.com/17mohak/strata">code is public</a>. Write to <a href="mailto:hey@mohak.codes">hey@mohak.codes</a>.</p>
    </Leaflet>
  );
}
