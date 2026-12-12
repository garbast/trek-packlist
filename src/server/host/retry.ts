/** The host refuses a plugin's calls once its per-plugin rate limit is exhausted. */
const RATE_LIMITED = /rate limit exceeded/i;

export const DEFAULT_RETRY_DELAYS_MS = [100, 250, 500, 1000];

export const isRateLimited = (err: unknown): boolean =>
  RATE_LIMITED.test(String((err as Error)?.message ?? err));

/** Retries a host call the host refused for its rate limit; any other error is rethrown at once. */
export async function withHostRetry<T>(call: () => Promise<T>, delaysMs: number[] = DEFAULT_RETRY_DELAYS_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      const delay = delaysMs[attempt];
      if (delay === undefined || !isRateLimited(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
