/** Continue with Google, the half that runs in the page. The other half is lib/google/server.ts. */
import type { Claim, Reason } from "../google/server.ts";

/** Both of Google's settings were there when the site was built, see next.config.ts. Without them nothing about Google is shown. */
export const hasGoogle = process.env.STRATA_GOOGLE === "1";

/**
 * Google refuses its sign-in inside the browsers that some apps bring along. Strata on an iPhone's home screen looks like one of them,
 * and is not: `standalone`.
 */
export const inApp = (agent: string, standalone = false) =>
  /FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Line\/|MicroMessenger|Twitter|TikTok|musical_ly|Bytedance|Snapchat|Pinterest\/|; wv\)/i.test(agent)
  || (!standalone && /iPhone|iPad|iPod/.test(agent) && /AppleWebKit/.test(agent) && !/Safari\//.test(agent));

/** The whole page goes there: this site's isolation from other windows, which the splitter needs, rules out a small window. */
export const goToGoogle = (why: Reason) => location.assign(`/google/start?for=${why}`);

const post = (path: string, body: object = {}) => fetch(`/google/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export interface Arrival { claim?: Claim; problem?: string }
/** What came back from Google, when the address says that something did. Can be collected once. */
export async function arrival(): Promise<Arrival | null> {
  const here = new URL(location.href), how = here.searchParams.get("google");
  if (how === null) return null;
  here.searchParams.delete("google");
  history.replaceState(null, "", here);
  if (how === "no") return { problem: "Google was closed, so nothing has changed. You can sign in by email too." };
  if (how !== "done") return { problem: "Google sign-in did not go through. Try again, or sign in by email." };
  const r = await post("claim").catch(() => null);
  if (r?.ok) return { claim: await r.json() as Claim };
  return r?.status === 404 ? null : { problem: "No answer. Check the connection and try Google again." }; // 404: an old address, opened again
}

export async function driveKey() {
  const r = await post("token").catch(() => null);
  if (r?.ok) return await r.json() as { access: string; seconds: number; sub: string; email: string };
  return r?.status === 404 ? "none" as const : r?.status === 410 ? "withdrawn" as const : null;
}

/** Forget this device's key to Drive. With `revoke`, also withdraw Strata's access at Google. Null when this site did not answer. */
export async function leaveGoogle(revoke = false): Promise<{ revoked: boolean } | null> {
  const r = await post("leave", { revoke }).catch(() => null);
  return r?.ok ? await r.json() as { revoked: boolean } : null;
}
