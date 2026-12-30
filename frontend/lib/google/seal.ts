/**
 * Cookies that only this server can read: AES-GCM, with a key made from a secret that is in the server's settings anyway.
 * `use` keeps the cookies apart, so that one kind cannot be passed off as another.
 */
type Bytes = Uint8Array<ArrayBuffer>;
const text = new TextEncoder(), IV = 12;

export const toText = (b: Bytes) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const toBytes = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function keyFor(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey("raw", text.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: text.encode("strata"), info: text.encode("cookies 1") }, raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(value: object, use: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(use) }, await keyFor(secret), text.encode(JSON.stringify(value)));
  const all = new Uint8Array(IV + body.byteLength);
  all.set(iv);
  all.set(new Uint8Array(body), IV);
  return toText(all);
}

/** What was sealed, or null for anything else: another key, another use, a changed letter. */
export async function unseal<T extends object>(sealed: string | undefined, use: string, secret: string): Promise<T | null> {
  if (!sealed) return null;
  try {
    const all = toBytes(sealed), iv = all.slice(0, IV);
    const body = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: text.encode(use) }, await keyFor(secret), all.slice(IV));
    return JSON.parse(new TextDecoder().decode(body)) as T;
  } catch {
    return null;
  }
}
