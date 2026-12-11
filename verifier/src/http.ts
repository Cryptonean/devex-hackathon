/** Thrown when an outside service takes longer than its time limit. */
export class TimeoutError extends Error {}

/**
 * `fetch` that gives up after `timeoutMs`, even when the fetch ignores its
 * abort signal, so a slow outside service never hangs a claim.
 */
export async function fetchWithin(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new TimeoutError(`took longer than ${timeoutMs / 1000} s`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([fetcher(url, { ...init, signal: abort.signal }), late]);
  } finally {
    clearTimeout(timer);
  }
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Run `work` with an abort signal that fires after `ms`; a late answer is a timeout error. */
export async function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new TimeoutError(`took longer than ${ms / 1000} s`));
    }, ms);
  });
  try {
    return await Promise.race([work(abort.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}
