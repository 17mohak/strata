/**
 * Client for the stem splitter in /cloud. NEVER RUN AGAINST MODAL: tested against the Python service on one machine.
 *
 *   const cloud = new CloudSplitter({ url: process.env.NEXT_PUBLIC_STRATA_CLOUD_URL });
 *   const now = await cloud.state();                       // now.text is ready to show
 *   const { stems, gain } = await cloud.split(file, { signal, onProgress });
 */
import { STEMS } from "../engine/types.ts";
import type { Stem } from "../engine/types.ts";
import { pause, retry, Retryable, upload } from "./request.ts";
import type { Pause, Upload } from "./request.ts";

/** The limit in cloud/config.py. The server decides; checking here only saves an upload that would be refused. */
export const MAX_BYTES = 60_000_000;

export type CloudState =
  /** `waitSeconds` is above 0 when this connection has used its share of uploads for the hour. */
  | { state: "ready"; waitSeconds: number; text: string }
  /** `until` is an ISO date, the first of next month. */
  | { state: "out-of-credit"; until: string; text: string }
  | { state: "offline"; text: string }
  | { state: "not-configured"; text: string };

export type CloudErrorCode =
  | "cancelled" | "too-large" | "too-long" | "not-audio" | "rate-limited" | "failed"
  | Exclude<CloudState["state"], "ready">;

/** `message` is ready to show. */
export class CloudError extends Error {
  readonly code: CloudErrorCode;
  constructor(code: CloudErrorCode, message: string) {
    super(message);
    this.name = "CloudError";
    this.code = code;
  }
}

/** `done` runs from 0 to 1. An upload that has to start again goes back to 0. */
export type SplitProgress = { step: "upload" | "download"; done: number } | { step: "waiting" | "splitting" };

export interface SplitOptions {
  signal?: AbortSignal;
  onProgress?: (progress: SplitProgress) => void;
}

export interface CloudStems {
  /** 24-bit FLAC, 44.1 kHz, stereo. */
  stems: Record<Stem, Blob>;
  /** 1, or less when the stems were turned down together so that none clips. Divide by it to get the song's level back. */
  gain: number;
}

export interface CloudOptions {
  /** Address of the deployed service. Empty or missing means not configured. */
  url: string | undefined;
  /** For tests. */
  upload?: Upload;
  pause?: Pause;
}

const STILL = "Splitting in the browser still works.";
const TEXT = {
  ready: "Cloud splitting ready.",
  offline: `Cloud splitting does not answer. ${STILL}`,
  "not-configured": `Cloud splitting is not set up. ${STILL}`,
  cancelled: "Cancelled.",
  "too-large": "File over 60 MB.",
  "too-long": "Song over 10 minutes.",
  "not-audio": "File is not readable audio.",
  failed: `Cloud splitting failed. ${STILL}`,
};
const usedUp = (until: string) =>
  `Cloud splitting is used up until ${new Date(until).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}. ${STILL}`;
const shareUsed = (seconds: number) => `Upload limit reached. Next upload in ${Math.ceil(seconds / 60)} min.`;

const fail = (code: keyof typeof TEXT & CloudErrorCode) => new CloudError(code, TEXT[code]);
const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value);

const QUICK_TRIES = 6;            // about half a minute without a connection
const UPLOAD_TRIES = 3;           // each one counts against the server's hourly limit
const POLL_SECONDS = 3;
const ANSWER_SECONDS = 30;
const LONGEST_WAIT_SECONDS = 60;  // a server that asks for more patience than this has refused

export class CloudSplitter {
  readonly #url: string | null;
  readonly #upload: Upload;
  readonly #pause: Pause;

  constructor(options: CloudOptions) {
    this.#url = options.url && URL.canParse(options.url) ? options.url.replace(/\/+$/, "") : null;
    this.#upload = options.upload ?? upload;
    this.#pause = options.pause ?? pause;
  }

  /** Never throws, unless `signal` cancels it. */
  async state(signal?: AbortSignal): Promise<CloudState> {
    if (!this.#url) return { state: "not-configured", text: TEXT["not-configured"] };
    try {
      const answer = await this.#ask("/", 2, signal);
      if (answer.state === "ready") return { state: "ready", waitSeconds: Number(answer.wait) || 0, text: TEXT.ready };
      if (answer.state === "out-of-credit" && isDate(answer.until)) {
        return { state: "out-of-credit", until: answer.until, text: usedUp(answer.until) };
      }
    } catch (error) {
      if (error instanceof CloudError && error.code === "cancelled") throw error;
    }
    return { state: "offline", text: TEXT.offline };
  }

  /** Uploads a song and returns its four stems. Throws only CloudError. */
  async split(song: Blob, { signal, onProgress = () => {} }: SplitOptions = {}): Promise<CloudStems> {
    if (song.size > MAX_BYTES) throw fail("too-large");
    // Asked first, because a browser may lose the reason for a refusal that arrives in the middle of its upload.
    const now = await this.state(signal);
    if (now.state !== "ready") throw new CloudError(now.state, now.text);
    if (now.waitSeconds > 0) throw new CloudError("rate-limited", shareUsed(now.waitSeconds));

    // Chosen here, so that sending the same song again after a lost answer cannot start and charge a second job.
    // It is also the only key to the stems, so it has to be unguessable. (randomUUID would need https.)
    const job = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    try {
      await this.#send(job, song, onProgress, signal);
      const gain = await this.#result(job, onProgress, signal);
      const stems = {} as Record<Stem, Blob>;
      for (const [i, stem] of STEMS.entries()) {
        onProgress({ step: "download", done: i / STEMS.length });
        // No time limit: a stem can be tens of megabytes, and the signal can stop it.
        stems[stem] = await this.#request(`/jobs/${job}/${stem}.flac`, {}, QUICK_TRIES, (r) => r.blob(), signal);
      }
      onProgress({ step: "download", done: 1 });
      return { stems, gain };
    } finally {
      // Delivered, failed or cancelled: the server has no more use for the song. Nobody waits for this answer,
      // and if it never arrives the server deletes everything within about an hour.
      void this.#request(`/jobs/${job}`, { method: "DELETE" }, 3, async () => {}).catch(() => {});
    }
  }

  #send(job: string, song: Blob, onProgress: (p: SplitProgress) => void, signal?: AbortSignal): Promise<void> {
    return this.#attempt(UPLOAD_TRIES, signal, async (attempt) => {
      // The connection may have broken after the song had arrived. Asking is cheaper than sending it again.
      if (attempt > 0 && (await this.#exists(job, signal))) return;
      onProgress({ step: "upload", done: 0 });
      await judge(await this.#upload(`${this.#url}/jobs/${job}`, song, (done) => onProgress({ step: "upload", done }), signal));
      onProgress({ step: "upload", done: 1 });
    });
  }

  async #exists(job: string, signal?: AbortSignal): Promise<boolean> {
    const answer = await fetch(`${this.#url}/jobs/${job}`, { signal: limit(signal) });
    await answer.body?.cancel();
    return answer.ok;
  }

  async #result(job: string, onProgress: (p: SplitProgress) => void, signal?: AbortSignal): Promise<number> {
    // The server gives up on a job that never reports back, so this ends.
    for (let shown = ""; ; await this.#rest(signal)) {
      const answer = await this.#ask(`/jobs/${job}`, QUICK_TRIES, signal);
      if (answer.state === "done" && typeof answer.gain === "number" && answer.gain > 0) return answer.gain;
      if (answer.state !== "waiting" && answer.state !== "splitting") throw fail("failed");
      if (answer.state !== shown) onProgress({ step: answer.state });
      shown = answer.state;
    }
  }

  async #rest(signal?: AbortSignal): Promise<void> {
    await this.#attempt(1, signal, () => this.#pause(POLL_SECONDS, signal));
  }

  async #ask(path: string, tries: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const answer: unknown = await this.#request(path, {}, tries, (r) => r.json(), signal, ANSWER_SECONDS);
    return typeof answer === "object" && answer !== null ? { ...answer } : {};
  }

  /** The body is read inside the retry, because a connection can also break half way through an answer. */
  #request<T>(path: string, init: RequestInit, tries: number, read: (r: Response) => Promise<T>, signal?: AbortSignal, seconds?: number) {
    return this.#attempt(tries, signal, async () =>
      read(await judge(await fetch(this.#url + path, { ...init, signal: seconds ? limit(signal, seconds) : (signal ?? null) }))));
  }

  /** Turns everything that can go wrong into a CloudError. */
  async #attempt<T>(tries: number, signal: AbortSignal | undefined, work: (attempt: number) => Promise<T>): Promise<T> {
    try {
      return await retry(tries, async (attempt) => {
        try {
          return await work(attempt);
        } catch (error) {
          if (error instanceof CloudError || error instanceof Retryable || signal?.aborted) throw error;
          throw new Retryable(String(error));
        }
      }, this.#pause, signal);
    } catch (error) {
      if (signal?.aborted) throw fail("cancelled");
      throw error instanceof CloudError ? error : fail("offline");
    }
  }
}

function limit(signal?: AbortSignal, seconds = ANSWER_SECONDS): AbortSignal {
  const timeout = AbortSignal.timeout(seconds * 1000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Sorts answers into good, worth another try, and final. */
async function judge(response: Response): Promise<Response> {
  if (response.ok) return response;
  const body: { error?: unknown; until?: unknown } = await response.json().catch(() => ({})) ?? {};
  const wait = Number(response.headers.get("Retry-After")) || 0;
  switch (body.error) {
    case "too-large": case "too-long": case "not-audio": throw fail(body.error);
    case "out-of-credit": throw isDate(body.until) ? new CloudError("out-of-credit", usedUp(body.until)) : fail("failed");
  }
  if (wait > LONGEST_WAIT_SECONDS) throw response.status === 429 ? new CloudError("rate-limited", shareUsed(wait)) : fail("offline");
  if (response.status >= 500 || response.status === 429 || response.status === 408) throw new Retryable(`status ${response.status}`, wait);
  throw fail("failed");
}
