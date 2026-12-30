"use client";
import { useEffect, useState } from "react";
import { account, deleteAccount, sendLink, signInWithCode, signOut, syncNow } from "@/lib/state/account";
import { controls, deck } from "@/lib/state/deck";
import { drive, leaveDrive } from "@/lib/state/drive";
import { goToGoogle, hasGoogle, inApp } from "@/lib/state/google";
import { SmallPrint } from "./Hello";
import { Told } from "./Told";
import { sound } from "@/lib/state/sound";
import { useStore } from "@/lib/state/store";

/** Going to the mail app can make a phone forget this page, so it remembers for an hour that an email is on its way. */
const WAITING = "strata-waiting", HOUR = 3_600_000;
function waitingFor(): string {
  try {
    const w = JSON.parse(localStorage.getItem(WAITING) ?? "null") as { email: string; at: number } | null;
    return w && Date.now() - w.at < HOUR ? w.email : "";
  } catch {
    return "";
  }
}
function wait(email: string | null) {
  try {
    if (email) localStorage.setItem(WAITING, JSON.stringify({ email, at: Date.now() }));
    else localStorage.removeItem(WAITING);
  } catch {}
}

export function AccountTray() {
  const { user, status, standIn, link } = useStore(account, (s) => s);
  const { limit, used, have, sending, problem } = useStore(sound, (s) => s), songs = Object.keys(have).length;
  const { email: driveOf, have: inDrive, sending: going, waiting, problem: driveProblem } = useStore(drive, (s) => s), kept = Object.values(inDrive).filter((s) => s.split).length;
  const [app, setApp] = useState(false);
  const [email, setEmail] = useState(""), [busy, setBusy] = useState(false), [sent, setSent] = useState(false), [asking, setAsking] = useState(false);
  const [code, setCode] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only the browser knows which one it is
    setApp(inApp(navigator.userAgent, (navigator as Navigator & { standalone?: boolean }).standalone));
    const was = waitingFor();
    if (!was) return;
    setEmail(was);
    setSent(true);
  }, []);
  const again = () => {
    wait(null);
    setSent(false);
    setCode("");
  };
  const run = (f: () => Promise<unknown>) => async () => {
    controls.sound("press");
    setBusy(true);
    try {
      await f();
    } catch (e) {
      controls.notice((e as Error).message);
    }
    setBusy(false);
  };
  /** The page leaves for Google and comes back, which would end a split half way. */
  const google = (why: "signin" | "drive") => () => {
    controls.sound("press");
    if (deck.get().work || controls.line.active) return controls.notice("A song is being split. Wait until it is done, because this page goes to Google and back.");
    goToGoogle(why);
  };
  const offer = hasGoogle && !standIn;
  return (
    <div className="exports account">
      {offer && !user && !sent && (
        <fieldset>
          <legend>SIGN IN</legend>
          {app ? <p>Google sign-in doesn&rsquo;t work inside this app. Open Strata in Safari or Chrome for that, or use your email.</p> : <>
            <button type="button" className="google" disabled={busy} onClick={google("signin")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- Google's own picture, already the right size */}
              <img src="/google-g.png" width={20} height={20} alt="" />Continue with Google</button>
            <p>Your songs are kept in your own Google Drive and play on all your devices.</p>
            <p className="fine">Google asks if Strata may use Drive. It only gets a folder of its own there and can&rsquo;t see anything else. You can leave that unticked.</p>
          </>}
        </fieldset>
      )}
      <fieldset>
        <legend>{user ? "SIGNED IN" : offer && !sent ? "OR BY EMAIL" : "SIGN IN"}</legend>
        {user ? (
          <>
            <p className="big">{user.email}</p>
            <p role="status">{status?.text}</p>
            <div className="two">
              <button type="button" className="go" disabled={busy} onClick={run(async () => syncNow())}>SYNC NOW</button>
              <button type="button" className="go" disabled={busy} onClick={run(signOut)}>SIGN OUT</button>
            </div>
          </>
        ) : sent && !standIn ? (
          <form onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await signInWithCode(email, code);
              wait(null);
              setSent(false);
              deck.set({ tab: "crate" });
            })();
          }}>
            <p role="status">Email sent to {email}. Press the button in it. If it shows a code, you can type that here instead.</p>
            <label>Code from the email
              <input className="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" maxLength={10} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></label>
            <div className="two">
              <button type="button" className="go" onClick={again}>START AGAIN</button>
              <button type="submit" className="go" disabled={busy || code.length < 6}>SIGN IN</button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await sendLink(email);
              wait(email);
              setSent(true);
            })();
          }}>
            <label>Email address
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" /></label>
            <p className="fine">You get an email that signs you in. No password to make or lose.</p>
            {sent && standIn && link && <p role="status">No email was sent. <a href={link}>Open the link it would have held</a></p>}
            <button type="submit" className="go" disabled={busy || !email}>SEND THE EMAIL</button>
          </form>
        )}
      </fieldset>
      {offer && user && (
        <fieldset>
          <legend>GOOGLE DRIVE</legend>
          {driveOf ? (
            <>
              <p className="big">{driveOf}</p>
              <p role="status">{kept} {kept === 1 ? "song" : "songs"} in your Strata folder.{going ? ` Saving ${waiting > 1 ? `${waiting} more` : "another"}, keep this page open.` : ""}{driveProblem ? ` ${driveProblem}` : ""}</p>
              <p className="fine">Each has the split song and the file you added. They stay in your Drive if you turn this off.</p>
              <button type="button" className="go" disabled={busy} onClick={run(async () => leaveDrive(user))}>TURN OFF ON THIS DEVICE</button>
            </>
          ) : (
            <>
              <p>Keep your songs in a Strata folder in your own Drive, and play them on your other devices.</p>
              {driveProblem && <p role="status" className="warn">{driveProblem}</p>}
              <p className="fine">{app ? "This doesn\u2019t work inside this app. Open Strata in Safari or Chrome to turn it on." : "Strata only sees the files it makes there, never the rest of your Drive."}</p>
              {!app && <button type="button" className="go" disabled={busy} onClick={google("drive")}>TURN ON DRIVE</button>}
            </>
          )}
        </fieldset>
      )}
      <fieldset>
        <legend>WHAT SYNCS</legend>
        <p>Your crate list, beat grids, sections, keys, corrections and cue points.</p>
        {driveOf ? <p>The sound goes through your Google Drive: sign in anywhere, press a song in the crate and it plays.{songs > 0 ? ` ${songs} from before ${songs === 1 ? "is" : "are"} in your account as well.` : ""}</p> : limit > 0 ? (
          <>
            <p>The sound too: sign in anywhere, press a song in the crate and it plays. Only you can fetch it.</p>
            <p role="status">{songs} {songs === 1 ? "song" : "songs"} stored, {Math.round(used / 1e6)} of {Math.round(limit / 1e6)} MB.{sending ? " Saving another." : used >= limit ? " Full: remove a song to make room." : ""}{problem ? ` ${problem}` : ""}</p>
          </>
        ) : !user ? <p>{offer ? "The sound comes along too, through your own Google Drive." : "The sound comes along too, for accounts that were given room for it."}</p> : <p>Sound never leaves this device. On another one the song is listed, and plays once you drop its file there.</p>}
        <p className="fine">Everything on the deck works signed out too.</p>
        <Told />
        <SmallPrint />
      </fieldset>
      {standIn && (
        <fieldset className="standin">
          <legend>STAND-IN</legend>
          <p>No server is connected yet, so this account lives only in this browser. It behaves like the real one: signing in, syncing, signing out and deleting can all be tried.</p>
        </fieldset>
      )}
      {user && (
        <fieldset>
          <legend>DELETE ACCOUNT</legend>
          <p>Removes the account and everything stored under it. Songs added on this device stay in its crate{offer ? ", and the Strata folder stays in your Drive" : ""}.</p>
          <button type="button" className="go" disabled={busy} onBlur={() => setAsking(false)} onClick={asking ? run(async () => {
            const more = await deleteAccount();
            setAsking(false);
            if (more) controls.notice(more, 15000);
          }) : () => setAsking(true)}>{asking ? "YES, DELETE IT" : "DELETE"}</button>
        </fieldset>
      )}
    </div>
  );
}
