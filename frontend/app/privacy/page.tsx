import type { Metadata } from "next";
import { Leaflet } from "@/components/Leaflet";
import { hasGoogle } from "@/lib/state/google";

export const metadata: Metadata = { title: "Privacy policy, Strata", description: "What Strata stores, where, why, and how to remove it." };

export default function Privacy() {
  return (
    <Leaflet title="Privacy policy" dated={hasGoogle ? "30 December 2026" : "29 December 2026"}>
      <p>Strata, at strata.mohak.codes, is made and run by Mohak Mandwani. This page says what it stores, where and why. In short:</p>
      <ul>
        <li>Your music is split on your own device, not on a server.</li>
        <li>Strata notes the title and artist of songs people split, so I can see what it&rsquo;s being used for. It doesn&rsquo;t note who split them, and you can switch it off.</li>
        <li>You can use everything on the deck without an account.</li>
        <li>With an account, Strata keeps your email address and your song list so that they follow you. Delete the account and they go.</li>
        <li>No advertising, no selling of data, no cookies for tracking.</li>
      </ul>

      <h2>Without an account</h2>
      <p>The songs you add, their layers and what Strata worked out about them are kept in your browser&rsquo;s own storage, on your device. What you change in a demo song is kept there too. Remove a song in the crate to delete it, or clear the site&rsquo;s data in your browser to delete everything.</p>

      <h2>Which songs are split</h2>
      <p>When a song has been split, Strata sends its title and artist, as written inside the file, with its tempo, its key and whether it worked. I use this to see what people play and what goes wrong.</p>
      <ul>
        <li>The sound is never part of it, and neither is the file&rsquo;s name. A file without a title inside is only counted.</li>
        <li>Your email address, account and IP address are not stored with it. What is stored is a count for each song and day. After 90 days only a total for each song is kept.</li>
        <li>Only I see it, in a private dashboard. It is stored at Cloudflare.</li>
        <li><b>To switch it off,</b> press &ldquo;Turn off&rdquo; where you add songs or in the account panel. In a browser that sends the Global Privacy Control signal it is off from the start.</li>
      </ul>
      <p>Because nothing says who a count came from, one that was already sent cannot be found again and removed.</p>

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
      {hasGoogle ? <>
        <p>You can sign in with Google instead of an email. Google then asks whether Strata may use your Drive as well. You can say no to that and still sign in, or turn it on later.</p>
        <ul>
          <li><b>What Strata receives:</b> your Google account&rsquo;s email address and its ID number, and for a work account the name of its domain. If you allow Drive, also permission to create files in your Drive and to open, change and bin the files that Strata made there. It cannot see anything else in your Drive.</li>
          <li><b>What it is used for:</b> signing you in, saving the songs you add in a folder called Strata in your own Drive, and playing them on your other devices. Nothing else. Playing a song from your Drive is never part of the song counts above.</li>
          <li><b>What is saved in your Drive:</b> for each song, the file you added and a compressed copy of its layers. They go straight from your device to Google, not through a server of mine. Removing a song in Strata moves both files to your Drive&rsquo;s bin.</li>
          <li><b>Where the rest is kept:</b> your email address and ID number are stored with your account, as above. The key that lets Strata reach your Drive is kept encrypted in a cookie on your device, together with that address and number. About once an hour the server that hosts Strata uses it to ask Google for a pass that is good for the next hour. The server keeps neither.</li>
          <li><b>Who it is shared with:</b> nobody, apart from the services that run Strata and are named on this page. It is never sold, never used for advertising and never used to train AI models, and no person reads it unless you ask for help with it or the law requires it.</li>
          <li><b>How to stop it:</b> signing out, or turning Drive off in the account panel, removes the key from that device. To withdraw Strata&rsquo;s access everywhere, use your <a href="https://myaccount.google.com/connections">Google account</a>. Deleting your Strata account withdraws it too, when you do that on a device where Drive is on. Files in your Drive are yours and stay until you delete them.</li>
        </ul>
      </> : <>
        <p><b>This is being prepared and is not switched on yet.</b> Today Strata receives nothing from Google. Once it is on, this is what will apply.</p>
        <ul>
          <li><b>What Strata receives:</b> your Google account&rsquo;s email address and its ID number. If you also allow Drive, permission to create files in your Drive and to open and change the files that Strata made or that you picked for it. It cannot see the rest of your Drive.</li>
          <li><b>What it is used for:</b> signing you in, saving the songs you add in a folder called Strata in your own Drive, and playing them on your other devices. Nothing else. Songs that come from your Drive are not part of the song counts above.</li>
          <li><b>Where it is kept:</b> the songs stay in your Drive. Your email address and ID number are stored with your account, as above. The key that lets Strata reach your Drive is kept encrypted in a cookie on your device.</li>
          <li><b>Who it is shared with:</b> nobody, apart from the services that run Strata and are named on this page. It is never sold, never used for advertising and never used to train AI models, and no person reads it unless you ask for help with it or the law requires it.</li>
          <li><b>How to stop it:</b> withdraw Strata&rsquo;s access at any time in your <a href="https://myaccount.google.com/connections">Google account</a>, or delete your Strata account, which withdraws it too. Files in your Drive are yours and stay until you delete them.</li>
        </ul>
      </>}
      <p>Strata&rsquo;s use and transfer of information received from Google APIs to any other app will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>

      <h2>Visits</h2>
      <p>Visits are counted with GoatCounter, without cookies: which page was opened, the site you came from, your screen size, and that a song was split or an export was made. GoatCounter is not told which song. It can also work out your browser and country from the visit.</p>

      <h2>Other services that see a request from your device</h2>
      <p>Like any website, these see your IP address when your browser asks them for something: Vercel, which hosts the site; Cloudflare, which serves the counting script and receives the song counts; and Hugging Face, from which the splitter is downloaded the first time you split a song.{hasGoogle ? " With Google Drive on, your browser also talks to Google." : ""}</p>

      <h2>Sharing</h2>
      <p>A link you make with SHARE carries the analysis of a song inside the link itself: title, artist, tempo, sections and drops. It never carries the sound. Anyone who has the link can see what is in it.</p>

      <h2>Deleting your data</h2>
      <p>Removing a song removes it from your account too. DELETE in the account panel removes your account with its email address, list and stored sound.{hasGoogle ? " A Strata folder in your Google Drive stays, because it is yours: delete it there if you want it gone." : ""} You can also write to me and I will do it, or send you a copy of what is stored about you.</p>

      <h2>Changes and questions</h2>
      <p>If this policy changes, the new one appears here with a new date. Questions go to <a href="mailto:hey@mohak.codes">hey@mohak.codes</a>.</p>
    </Leaflet>
  );
}
