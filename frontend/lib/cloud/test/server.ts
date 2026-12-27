/** A real HTTP server that answers from a script, so that sockets break, stall and close as they do outside a test. */
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Request { method: string; path: string; body: Buffer; type: string | undefined }
type Answer = (response: ServerResponse, request: Request) => void;

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): Answer =>
  (response) => response.writeHead(status, { "Content-Type": "application/json", ...headers }).end(JSON.stringify(body));
export const bytes = (body: string): Answer => (response) => response.writeHead(200, { "Content-Type": "audio/flac" }).end(body);
export const gone: Answer = json(404, { error: "gone" });
/** Closes the connection without an answer. */
export const cut: Answer = (response) => response.destroy();
/** Promises more than it sends, then closes the connection. */
export const cutHalfWay: Answer = (response) => {
  response.writeHead(200, { "Content-Length": "100" });
  response.write("half", () => response.destroy());
};
export const never: Answer = () => {};

export class ScriptedServer {
  readonly log: Request[] = [];
  /** Answers per kind of request, used up in order. The last one stays. */
  readonly script: Record<string, Answer[]> = {
    "GET /": [json(200, { state: "ready", wait: 0 })],
    "POST job": [json(202, { state: "waiting" })],
    "GET job": [json(200, { state: "waiting" }), json(200, { state: "splitting" }), json(200, { state: "splitting" }), json(200, { state: "done", gain: 0.5 })],
    "GET stem": [(response, request) => bytes(request.path.split("/").at(-1)!)(response, request)],
    "DELETE job": [(response) => response.writeHead(204).end()],
  };
  url = "";
  /** Called when a request has arrived in full, before it is answered. */
  onRequest: (kind: string) => void = () => {};
  readonly #server = createServer((request, response) => void this.#answer(request, response));

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
    return this;
  }

  stop(): void {
    this.#server.closeAllConnections();
    this.#server.close();
  }

  count = (kind: string) => this.log.filter((r) => kindOf(r) === kind).length;

  /** Resolves when the newest request is of this kind. */
  async until(kind: string): Promise<void> {
    for (const end = Date.now() + 5000; !this.log.length || kindOf(this.log.at(-1)!) !== kind;) {
      if (Date.now() > end) throw new Error(`No ${kind}`);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  }

  async #answer(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    try {
      for await (const chunk of incoming) chunks.push(chunk as Buffer);
    } catch {
      return;      // the client went away
    }
    const request = { method: incoming.method!, path: incoming.url!, body: Buffer.concat(chunks), type: incoming.headers["content-type"] };
    this.log.push(request);
    const kind = kindOf(request);
    this.onRequest(kind);
    const answers = this.script[kind]!;
    (answers.length > 1 ? answers.shift()! : answers[0]!)(response, request);
  }
}

function kindOf({ method, path }: Request): string {
  return `${method} ${path === "/" ? "/" : path.endsWith(".flac") ? "stem" : "job"}`;
}
