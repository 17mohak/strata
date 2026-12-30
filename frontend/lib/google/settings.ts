import { keys } from "./keys.ts";
import type { Google } from "./server.ts";

/** Both come from Vercel's settings. The secret is only ever read here, on the server. Set-up: docs/NEEDS_OWNER.md. */
export function route(work: (request: Request, google: Google) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    const google = keys(process.env);
    return google ? work(request, google) : new Response(null, { status: 404 });
  };
}
