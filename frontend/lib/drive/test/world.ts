/** A Google Drive in memory that follows its documents: folders, tags, the bin, resumable uploads, refusals. For tests only. */
import { createHash, randomUUID } from "node:crypto";

export interface Thing { id: string; name: string; mimeType: string; parents: string[]; appProperties: Record<string, string>; trashed: boolean; createdTime: number; body?: Buffer }
interface Session { meta: Partial<Thing>; size: number; got: Buffer; file?: Thing }

const API = "https://www.googleapis.com/drive/v3/files", UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const sorry = (status: number, reason: string) => Response.json({ error: { code: status, message: reason, errors: [{ domain: "x", reason }] } }, { status });

export class FakeDrive {
  things = new Map<string, Thing>();
  sessions = new Map<string, Session>();
  calls: string[] = [];
  /** access tokens that work */
  tokens = new Set(["t1"]);
  room = Infinity;
  pageSize = 1000;
  /** what goes wrong next, one per request; null lets one through */
  trouble: ("offline" | "lost" | "half" | "damaged" | "expired" | [number, string] | null)[] = [];
  hideLocation = false;
  private clock = 0;

  names = () => [...this.things.values()].filter((t) => !t.trashed).map((t) => this.path(t)).sort();
  private path(t: Thing): string {
    const p = this.things.get(t.parents[0] ?? "");
    return (p ? `${this.path(p)}/` : "") + t.name;
  }
  /** in the bin itself or inside something that is */
  private binned(t: Thing): boolean {
    const p = this.things.get(t.parents[0] ?? "");
    return t.trashed || (!!p && this.binned(p));
  }
  private add(meta: Partial<Thing>, body?: Buffer): Thing {
    const t: Thing = { id: randomUUID(), name: "", mimeType: "", parents: [], appProperties: {}, trashed: false, ...meta, createdTime: ++this.clock, ...(body ? { body } : {}) };
    this.things.set(t.id, t);
    return t;
  }
  private shown = (t: Thing, damaged = false) => ({ id: t.id, name: t.name, mimeType: t.mimeType, appProperties: t.appProperties, ...(t.body ? { size: String(t.body.length), sha256Checksum: damaged ? "0".repeat(64) : createHash("sha256").update(t.body).digest("hex") } : {}) });

  fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input)), method = init.method ?? "GET", headers = new Headers(init.headers), at = url.origin + url.pathname;
    const session = url.searchParams.get("upload_id"), bad = this.trouble.shift() ?? null;
    this.calls.push(`${method} ${at === UPLOAD ? (session ? "session" : "begin") : url.pathname.replace("/drive/v3/", "").replace(/files\/.+/, "file")}${headers.has("content-range") ? ` ${headers.get("content-range")}` : ""}`);
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (bad === "offline") throw new TypeError("fetch failed");
    if (Array.isArray(bad)) return sorry(...bad);
    if (!session && !this.tokens.has(headers.get("authorization")?.replace("Bearer ", "") ?? "")) return sorry(401, "authError");

    if (at === UPLOAD && !session) {
      const id = randomUUID(), size = Number(headers.get("x-upload-content-length"));
      if (size > this.room) return sorry(403, "storageQuotaExceeded");
      this.sessions.set(id, { meta: JSON.parse(String(init.body)), size, got: Buffer.alloc(0) });
      return new Response(null, { headers: { "x-guploader-uploadid": id, ...(this.hideLocation ? {} : { location: `${UPLOAD}?uploadType=resumable&upload_id=${id}` }) } });
    }
    if (at === UPLOAD) {
      const s = this.sessions.get(session!);
      if (!s || bad === "expired") return this.sessions.delete(session!), sorry(404, "notFound");
      const range = /^bytes (\*|(\d+)-(\d+))\/(\d+)$/.exec(headers.get("content-range") ?? "");
      if (range?.[1] !== "*") {
        const body = Buffer.from(await new Response(init.body).arrayBuffer()), from = Number(range?.[2] ?? 0);
        if (from !== s.got.length) return sorry(400, "invalid range");
        s.got = Buffer.concat([s.got, bad === "half" ? body.subarray(0, body.length >> 1) : body]);
        if (bad === "half") throw new TypeError("connection lost");
      }
      if (s.got.length < s.size) return new Response(null, { status: 308, headers: s.got.length ? { range: `bytes=0-${s.got.length - 1}` } : {} });
      if (!s.file) this.room -= s.size;
      s.file ??= this.add(s.meta, s.got);
      if (bad === "lost") throw new TypeError("answer lost");
      return Response.json(this.shown(s.file, bad === "damaged"));
    }
    if (at === API && method === "POST") return Response.json({ id: this.add(JSON.parse(String(init.body))).id });
    if (at === API) {
      const all = [...this.things.values()].filter((t) => !this.binned(t)).sort((a, b) => a.createdTime - b.createdTime), from = Number(url.searchParams.get("pageToken") ?? 0), to = from + this.pageSize;
      return Response.json({ files: all.slice(from, to).map((t) => this.shown(t)), ...(to < all.length ? { nextPageToken: String(to) } : {}) });
    }
    const t = this.things.get(decodeURIComponent(url.pathname.split("/").pop()!));
    if (!t) return sorry(404, "notFound");
    if (method === "PATCH") return Object.assign(t, JSON.parse(String(init.body))), Response.json({ id: t.id });
    return new Response(new Uint8Array(t.body!), { headers: { "content-length": String(t.body!.length) } });
  }) as typeof fetch;
}
