/**
 * The person's own Google Drive, over plain fetch. Written from
 *   https://developers.google.com/workspace/drive/api/guides/manage-uploads       resumable uploads
 *   https://developers.google.com/workspace/drive/api/guides/handle-errors        what each refusal means
 *   https://developers.google.com/workspace/drive/api/reference/rest/v3/files     fields, tags and the bin
 * read on 30 December 2026.
 *
 * With the permission `drive.file`, Drive only ever shows the files that Strata made. Each one carries a tag with its role and
 * its song's id, so it is still found after someone renames or moves it. Folder: Strata, then one folder per song.
 */
export type DriveCode =
  | "offline"                      // no answer, or a passing failure: try again later
  | "signed-out"                   // the permission has ended
  | "full"
  | "missing"                      // the file is not there any more
  | "refused";                     // Drive said no, and will say no again

/** `message` is ready to show. */
export class DriveError extends Error {
  readonly code: DriveCode;
  constructor(code: DriveCode, message: string) {
    super(message);
    this.name = "DriveError";
    this.code = code;
  }
}

export type Role = "split" | "original";
export interface Held { file: string; size: number }
export interface DriveSong { folder?: string; split?: Held; original?: Held }
export interface Inventory { root: string | null; songs: Record<string, DriveSong> }

export interface DriveOptions {
  /** A token that still works. `stale` is one that Drive has just turned down. Throws a DriveError when there is none. */
  token: (stale?: string) => Promise<string>;
  /** For tests. */
  fetch?: typeof fetch;
  wait?: (seconds: number) => Promise<void>;
}

const API = "https://www.googleapis.com/drive/v3/files", UPLOAD = "https://www.googleapis.com/upload/drive/v3/files", FOLDER = "application/vnd.google-apps.folder";
const ROOT = "root", SONG = "song"; // roles of the folders
const TRIES = 4, ANSWER = "uploadType=resumable&fields=id,size,sha256Checksum";

const offline = () => new DriveError("offline", "Google Drive does not answer.");
const full = () => new DriveError("full", "Your Google Drive is full.");
const missing = () => new DriveError("missing", "The file is no longer in your Google Drive.");
const sleep = (s: number) => new Promise<void>((r) => setTimeout(r, s * 1000));

/** A name that every computer can keep, for people who have Drive as a folder there. */
export const safeName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/\.+$/, "").slice(0, 120).trim() || "Song";
/** The same for a file, whose ending has to survive. */
export const safeFile = (name: string) => {
  const ending = /\.[A-Za-z0-9]{1,5}$/.exec(name)?.[0] ?? "";
  return safeName(name.slice(0, name.length - ending.length)) + ending;
};
const KINDS: Record<string, string> = { mp3: "audio/mpeg", wav: "audio/wav", flac: "audio/flac", m4a: "audio/mp4", mp4: "video/mp4", aac: "audio/aac", ogg: "audio/ogg", opus: "audio/ogg", aif: "audio/aiff", aiff: "audio/aiff", webm: "audio/webm" };
export const kindOf = (fileName: string) => KINDS[/\.([^.]+)$/.exec(fileName)?.[1].toLowerCase() ?? ""] ?? "application/octet-stream";

export async function sha256(file: Blob): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function reasonOf(r: Response): Promise<string> {
  const d = await r.json().catch(() => null) as { error?: { errors?: { reason?: string }[]; status?: string } } | null;
  return d?.error?.errors?.[0]?.reason ?? d?.error?.status ?? "";
}
const QUOTA = /storageQuotaExceeded|teamDriveFileLimitExceeded|activeItemCreationLimitExceeded|numChildrenInNonRootLimitExceeded/i;
const SLOW = /rateLimitExceeded|userRateLimitExceeded|sharingRateLimitExceeded|backendError|internalError/i;

export function createDrive({ token, fetch: far = (...a: Parameters<typeof fetch>) => fetch(...a), wait = sleep }: DriveOptions) {
  /** One question, asked again where asking again can help. Every answer it returns is a good one. */
  async function call(url: string, init: RequestInit = {}): Promise<Response> {
    let key = await token(), renewed = false;
    for (let n = 1; ; n++) {
      let r: Response;
      try {
        r = await far(url, { ...init, headers: { ...init.headers as Record<string, string>, Authorization: `Bearer ${key}` } });
      } catch (e) {
        if (init.signal?.aborted) throw e;
        if (n >= TRIES) throw offline();
        await wait(2 ** (n - 1));
        continue;
      }
      if (r.ok) return r;
      if (r.status === 401) {
        if (renewed) throw new DriveError("signed-out", "Google no longer lets Strata reach your Drive.");
        renewed = true;
        key = await token(key);
        continue;
      }
      if (r.status === 404) throw missing();
      const why = await reasonOf(r);
      if (QUOTA.test(why)) throw full();
      if (r.status === 429 || r.status >= 500 || SLOW.test(why)) {
        if (n >= TRIES) throw offline();
        await wait(2 ** (n - 1));
        continue;
      }
      throw new DriveError("refused", `Google Drive refused (${why || r.status}).`);
    }
  }
  const make = async (body: object) => (await (await call(`${API}?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json() as { id: string }).id;

  /** Everything Strata has in this Drive, without what lies in the bin. Of two copies the older one counts. */
  async function look(): Promise<Inventory> {
    const found: Inventory = { root: null, songs: {} };
    for (let page = ""; ; ) {
      const ask = new URLSearchParams({ q: "trashed = false", spaces: "drive", pageSize: "1000", orderBy: "createdTime", fields: "nextPageToken,files(id,size,appProperties)", ...(page ? { pageToken: page } : {}) });
      const d = await (await call(`${API}?${ask}`)).json() as { nextPageToken?: string; files?: { id: string; size?: string; appProperties?: { strata?: string; song?: string } }[] };
      for (const f of d.files ?? []) {
        const { strata: role, song: id } = f.appProperties ?? {};
        if (role === ROOT) found.root ??= f.id;
        if (!id) continue;
        const s = (found.songs[id] ??= {});
        if (role === SONG) s.folder ??= f.id;
        else if (role === "split" || role === "original") s[role] ??= { file: f.id, size: Number(f.size) || 0 };
      }
      if (!d.nextPageToken) return found;
      page = d.nextPageToken;
    }
  }

  const makeRoot = () => make({ name: "Strata", mimeType: FOLDER, appProperties: { strata: ROOT } });
  const makeFolder = (root: string, id: string, name: string) => make({ name: safeName(name), mimeType: FOLDER, parents: [root], appProperties: { strata: SONG, song: id } });

  /** Where an upload got to: finished, or how many bytes arrived. Null when Drive has forgotten about it. */
  async function reached(session: string, size: number): Promise<Response | number | null> {
    const r = await far(session, { method: "PUT", headers: { "Content-Range": `bytes */${size}` } });
    if (r.ok) return r;
    if (r.status === 308) return Number(/-(\d+)$/.exec(r.headers.get("range") ?? "")?.[1] ?? -1) + 1;
    if (r.status >= 500) throw offline();
    return null;
  }

  /** Sends a file and makes sure that what arrived is what was sent. Goes on where it stopped when the line breaks. */
  async function upload(file: Blob, { name, folder, song, role, kind }: { name: string; folder: string; song: string; role: Role; kind: string }): Promise<Held> {
    const print = await sha256(file), size = file.size;
    const done = async (r: Response): Promise<Held> => {
      const d = await r.json() as { id: string; size?: string; sha256Checksum?: string };
      if (d.sha256Checksum ? d.sha256Checksum === print : Number(d.size) === size) return { file: d.id, size };
      await bin(d.id).catch(() => {});
      throw new DriveError("refused", "The file arrived damaged in Google Drive.");
    };
    let session: string | null = null, from = 0, unsure = false;
    for (let n = 1; ; n++) {
      if (!session) {
        const begun = await call(`${UPLOAD}?${ANSWER}`, {
          method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": kind, "X-Upload-Content-Length": String(size) },
          body: JSON.stringify({ name, parents: [folder], mimeType: kind, appProperties: { strata: role, song } }),
        });
        // Pages can always read the second header. It names the same session, in case a browser hides the first.
        const id = begun.headers.get("x-guploader-uploadid");
        session = begun.headers.get("location") ?? (id && `${UPLOAD}?${ANSWER}&upload_id=${encodeURIComponent(id)}`);
        if (!session) throw new DriveError("refused", "Google Drive did not say where to send the file.");
        [from, unsure] = [0, false];
      }
      let sent: Response | null = null;
      try {
        if (unsure) {
          // Asked before anything is sent again, or a file whose answer got lost would be there twice.
          const at: Response | number | null = await reached(session, size);
          unsure = false;
          if (typeof at === "number") from = at;
          else if (at) sent = at;
          else session = null;
        }
        if (session) sent ??= await far(session, { method: "PUT", body: from ? file.slice(from) : file, headers: { "Content-Type": kind, ...(from ? { "Content-Range": `bytes ${from}-${size - 1}/${size}` } : {}) } });
      } catch {
        unsure = true;
      }
      if (sent?.ok) return done(sent);
      if (sent && (sent.status >= 500 || sent.status === 308)) unsure = true;
      else if (sent) {
        if (QUOTA.test(await reasonOf(sent))) throw full();
        session = null; // this session is over, a new one may work
      }
      if (n >= TRIES) throw offline();
      await wait(2 ** (n - 1));
    }
  }

  const fetchFile = (file: string, signal?: AbortSignal) => call(`${API}/${encodeURIComponent(file)}?alt=media`, { signal });

  /** Into Drive's bin, where it can be taken out again for 30 days. */
  async function bin(file: string): Promise<void> {
    try {
      await call(`${API}/${encodeURIComponent(file)}?fields=id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
    } catch (e) {
      if (!(e instanceof DriveError && e.code === "missing")) throw e;
    }
  }

  return { look, makeRoot, makeFolder, upload, fetchFile, bin };
}
export type Drive = ReturnType<typeof createDrive>;
