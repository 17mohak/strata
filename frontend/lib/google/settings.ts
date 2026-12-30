import type { Google } from "./server.ts";

/** Both come from Vercel's settings. The secret is only ever read here, on the server. Set-up: docs/NEEDS_OWNER.md. */
export function route(work: (request: Request, google: Google) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    const id = process.env.GOOGLE_CLIENT_ID?.trim(), secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
    return id && secret ? work(request, { id, secret }) : new Response(null, { status: 404 });
  };
}
