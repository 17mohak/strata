/** Sending with progress, pausing and trying again. Nothing here knows about songs. */

/** Nobody answered, or the answer was a passing failure. Worth another try, after `seconds` if the server said so. */
export class Retryable extends Error {
  readonly seconds: number;
  constructor(message: string, seconds = 0) {
    super(message);
    this.seconds = seconds;
  }
}

export type Upload = (url: string, body: Blob, onProgress: (done: number) => void, signal?: AbortSignal) => Promise<Response>;
export type Pause = (seconds: number, signal?: AbortSignal) => Promise<void>;

/** fetch cannot report how much of an upload has been sent, so browsers use XMLHttpRequest. Node has only fetch. */
export const upload: Upload = (url, body, onProgress, signal) =>
  typeof XMLHttpRequest === "undefined"
    ? fetch(url, { method: "POST", body, headers: { "Content-Type": "application/octet-stream" }, signal: signal ?? null })
    : new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const request = new XMLHttpRequest();
        const abort = () => request.abort();
        const end = (settle: () => void) => () => {
          signal?.removeEventListener("abort", abort);
          settle();
        };
        request.upload.onprogress = (e) => onProgress(e.lengthComputable ? e.loaded / e.total : 0);
        request.onload = end(() => {
          const wait = request.getResponseHeader("Retry-After");
          resolve(new Response(request.responseText, { status: request.status, headers: wait ? { "Retry-After": wait } : {} }));
        });
        request.onerror = end(() => reject(new TypeError("upload failed")));
        request.onabort = end(() => reject(new DOMException("upload cancelled", "AbortError")));
        signal?.addEventListener("abort", abort);
        request.open("POST", url);
        request.setRequestHeader("Content-Type", "application/octet-stream");
        request.send(body);
      });

export const pause: Pause = (seconds, signal) =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, seconds * 1000);
    signal?.addEventListener("abort", stop, { once: true });
  });

/** 1, 2, 4 ... 30 seconds, cut by up to half at random so that clients that failed together do not return together. */
export const backoff = (attempt: number, random = Math.random()) => Math.min(30, 2 ** attempt) * (1 - random / 2);

/** Runs `work` until it returns, fails for good, or has been `Retryable` this many times. */
export async function retry<T>(tries: number, work: (attempt: number) => Promise<T>, wait: Pause, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work(attempt);
    } catch (error) {
      if (!(error instanceof Retryable) || attempt + 1 >= tries) throw error;
      await wait(Math.max(error.seconds, backoff(attempt)), signal);
    }
  }
}
