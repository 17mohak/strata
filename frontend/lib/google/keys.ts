/**
 * The two values from Vercel's settings, or nothing when they can't be right. The client ID goes into the address of Google's
 * page, where everyone can read it, so a secret pasted into its place must never get that far.
 */
export function keys(env: Record<string, string | undefined>): { id: string; secret: string } | undefined {
  const id = env.GOOGLE_CLIENT_ID?.trim(), secret = env.GOOGLE_CLIENT_SECRET?.trim();
  return id && secret && isId(id) && !isId(secret) ? { id, secret } : undefined;
}
const isId = (value: string) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(value);
