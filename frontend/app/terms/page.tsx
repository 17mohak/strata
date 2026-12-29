import type { Metadata } from "next";
import Link from "next/link";
import { Leaflet } from "@/components/Leaflet";

export const metadata: Metadata = { title: "Terms, Strata", description: "The terms for using Strata." };

export default function Terms() {
  return (
    <Leaflet title="Terms of use" dated="29 December 2026">
      <p>Strata is a free personal project by Mohak Mandwani. By using it you agree to the following.</p>
      <h2>Your music</h2>
      <p>Your songs stay yours. Only add music that you have the right to use, and follow the copyright rules that apply to what you make from it. Strata does not give you any rights to someone else&rsquo;s song or its layers.</p>
      <h2>Personal use</h2>
      <p>Strata is offered for personal, non-commercial use. The model that splits the songs was released by its makers for personal and research use.</p>
      <h2>Accounts</h2>
      <p>An account is optional. Do not try to break into other accounts, overload the service or use it for anything illegal. An account that does may be closed. You can delete your own at any time.</p>
      <h2>No promises</h2>
      <p>Strata comes as it is, without a warranty. It can make mistakes about a song, change, or stop. Keep your own copies of anything that matters to you. As far as the law allows, I am not liable for loss that comes from using it.</p>
      <h2>Demo songs</h2>
      <p>The demo songs belong to their artists and are used under the Creative Commons licences shown on the deck.</p>
      <h2>Privacy and questions</h2>
      <p>The <Link href="/privacy">privacy policy</Link> says what is stored. If these terms change, the new ones appear here with a new date. Write to <a href="mailto:hey@mohak.codes">hey@mohak.codes</a>.</p>
    </Leaflet>
  );
}
