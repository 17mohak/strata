/** A pretend Supabase on port 4010 for account.mjs and phone.mjs, and a way to give a page a song of its own without splitting one. */
import { createServer } from "node:http";

export const files = new Map(), log = [], room = { bytes: 900e6 };
const USER = { id: "0a1b2c3d-0000-4000-8000-000000000001", email: "a@example.com" }, rows = new Map();
let seq = 0;
export const server = createServer(async (q, a) => {
  const parts = [];
  for await (const c of q) parts.push(c);
  const raw = Buffer.concat(parts), body = q.headers["content-type"]?.includes("json") ? JSON.parse(raw) : raw, path = q.url.split("?")[0];
  const send = (v, status = 200) => a.writeHead(status, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, authorization, apikey, content-type", "Access-Control-Allow-Methods": "*", "Content-Type": Buffer.isBuffer(v) ? "application/octet-stream" : "application/json" }).end(Buffer.isBuffer(v) ? v : JSON.stringify(v));
  if (q.method === "OPTIONS") return send({});
  if (path === "/auth/v1/otp") return log.push(`email to ${body.email}`), send({});
  if (path === "/auth/v1/verify" && body.token && body.token !== "123456") return send({ error_code: "otp_expired" }, 403);
  if (path === "/auth/v1/verify") return send({ access_token: "t", refresh_token: "r", expires_in: 3600, user: USER });
  if (q.headers.authorization !== "Bearer t") return send({ code: "nobody" }, 401);
  if (path === "/rest/v1/strata_records") return send([...rows.values()].filter((r) => r.seq > +/seq=gt\.(\d+)/.exec(q.url)[1]).sort((x, y) => x.seq - y.seq));
  if (path === "/rest/v1/rpc/strata_push") return send(body.changes.map((c) => {
    const k = `${c.collection}/${c.id}`, old = rows.get(k);
    if (old && old.seq !== c.base) return { seq: null };
    rows.set(k, { body: c.body, seq: ++seq });
    return { seq };
  }));
  if (path === "/rest/v1/rpc/strata_delete_account") return log.push(`account deleted with ${files.size} files left`), rows.clear(), send(null);
  if (path === "/rest/v1/strata_sound") return send(room.bytes ? [{ bytes: room.bytes }] : []);
  if (path === "/storage/v1/object/list/strata-sound") return send([...files].map(([k, f]) => ({ name: k.split("/").pop(), metadata: { size: f.length } })));
  const at = path.replace(/^\/storage\/v1\/object\/(authenticated\/)?strata-sound\/?/, "");
  if (q.method === "DELETE" && path.startsWith("/storage/")) return body.prefixes.forEach((p) => files.delete(p)), send([]);
  if (q.method === "POST" && path.startsWith("/storage/")) return files.set(at, raw), log.push(`stored ${(raw.length / 1e6).toFixed(1)} MB`), send({ Key: at });
  if (files.has(at)) return send(files.get(at));
  send({ code: "nothing here", path }, 404);
}).listen(4010);

/** The demo on the deck becomes a song of one's own. */
export const own = (page, song, title = "Mine") => page.evaluate(async (id, title) => {
    const d = window.strata.deck.get(), n = Math.round(d.song.duration * 44100), dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("stems", { create: true })).getDirectoryHandle(id, { create: true });
    const names = Object.keys(d.analysis.relief.level);
    for (let k = 0; k < 4; k++) {
      const [l, r] = await window.strata.controls.player.readPcm(k, 0, n), w = await (await dir.getFileHandle(`${names[k]}.pcm`, { create: true })).createWritable();
      await w.write(l); await w.write(r); await w.close();
    }
    const db = await new Promise((ok) => ((r) => (r.onsuccess = () => ok(r.result)))(indexedDB.open("strata", 1)));
    await new Promise((ok) => ((t) => (t.oncomplete = ok, t.objectStore("songs").put({ id, title, artist: "", fileName: "mine.mp3", added: Date.now(), analysis: d.base.analysis, levels: d.base.levels, corrections: {}, cue: 0, audio: true })))(db.transaction("songs", "readwrite")));
    await window.strata.controls.openCrate(id);
    window.strata.controls.setCorrections({});
  }, song, title);
