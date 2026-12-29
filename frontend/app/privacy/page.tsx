import type { Metadata } from "next";
import { Leaflet } from "@/components/Leaflet";

export const metadata: Metadata = { title: "Privacy policy, Strata", description: "What Strata stores, where, why, and how to remove it." };

export default function Privacy() {
  return (
    <Leaflet title="Privacy policy" dated="29 December 2026">
      <p>Strata, at strata.mohak.codes, is made and run by Mohak Mandwani. This page says what it stores, where and why. In short:</p>
      <ul>
        <li>Your songs are split on your own device. They are not uploaded for that.</li>
        <li>You can use everything on the deck without an account.</li>
        <li>With an account, Strata keeps your email address and your song list so that they follow you. Delete the account and they go.</li>
        <li>No advertising, no selling of data, no cookies for tracking.</li>
      </ul>

      <h2>Without an account</h2>
      <p>The songs you add, their layers and what Strata worked out about them are kept in your browser&rsquo;s own storage, on your device. Remove a song in the crate to delete it, or clear the site&rsquo;s data in your browser to delete everything.</p>

      <h2>With an account</h2>
      <p>Signing in is optional. Strata then stores, in a database run by Supabase in Ireland:</p>
      <ul>
        <li>your email address, to sign you in;</li>
        <li>your song list: title, artist, file name and the date you added each song;</li>
        <li>what Strata worked out about each song, such as tempo, key and sections, with your corrections and cue points;</li>
        <li>for some accounts, a compressed copy of the song&rsquo;s layers, so that it plays on your other devices. The account panel shows whether yours has this and how much it holds.</li>
      </ul>
      <p>Other users cannot see any of this. As the person who runs the database I could technically reach it. I only do so to fix a problem or if the law requires it. Sign-in emails are sent through Resend, which handles your address for that.</p>

      <h2>Signing in with Google, and Google Drive</h2>
      <p><b>This is being prepared and is not switched on yet.</b> Today Strata receives nothing from Google. Once it is on, this is what will apply.</p>
      <ul>
        <li><b>What Strata receives:</b> your Google account&rsquo;s email address and its ID number. If you also allow Drive, permission to create files in your Drive and to open and change the files that Strata made or that you picked for it. It cannot see the rest of your Drive.</li>
        <li><b>What it is used for:</b> signing you in, saving the songs you add in a folder called Strata in your own Drive, and playing them on your other devices. Nothing else.</li>
        <li><b>Where it is kept:</b> the songs stay in your Drive. Your email address and ID number are stored with your account, as above. The key that lets Strata reach your Drive is kept encrypted in a cookie on your device.</li>
        <li><b>Who it is shared with:</b> nobody, apart from the services that run Strata and are named on this page. It is never sold, never used for advertising and never used to train AI models, and no person reads it unless you ask for help with it or the law requires it.</li>
        <li><b>How to stop it:</b> withdraw Strata&rsquo;s access at any time in your <a href="https://myaccount.google.com/connections">Google account</a>, or delete your Strata account, which withdraws it too. Files in your Drive are yours and stay until you delete them.</li>
      </ul>
      <p>Strata&rsquo;s use and transfer of information received from Google APIs to any other app will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>

      <h2>Visits</h2>
      <p>Visits are counted with GoatCounter, without cookies: which page was opened, the site you came from, your screen size, and that a song was split or an export was made. Never which song. GoatCounter can also work out your browser and country from the visit.</p>

      <h2>Other services that see a request from your device</h2>
      <p>Like any website, these see your IP address when your browser asks them for something: Vercel, which hosts the site; Cloudflare, which serves the counting script; and Hugging Face, from which the splitter is downloaded the first time you split a song.</p>

      <h2>Sharing</h2>
      <p>A link you make with SHARE carries the analysis of a song inside the link itself: title, artist, tempo, sections and drops. It never carries the sound. Anyone who has the link can see what is in it.</p>

      <h2>Deleting your data</h2>
      <p>Removing a song removes it from your account too. DELETE in the account panel removes your account with its email address, list and stored sound. You can also write to me and I will do it, or send you a copy of what is stored about you.</p>

      <h2>Changes and questions</h2>
      <p>If this policy changes, the new one appears here with a new date. Questions go to <a href="mailto:hey@mohak.codes">hey@mohak.codes</a>.</p>
    </Leaflet>
  );
}
