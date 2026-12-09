const STATS_URL = process.env.STATS_URL ?? 'http://localhost:3005';

/** stats answered, with a status outside 2xx */
export class StatsHttpError extends Error {
  readonly status: number;

  constructor(status: number, body: string) {
    super(`stats responded with ${status}: ${body}`);
    this.status = status;
  }
}

export async function getJson(path: string) {
  const response = await fetch(`${STATS_URL}${path}`);
  if (!response.ok) {
    throw new Error(
      `stats responded with ${response.status}: ${await response.text()}`,
    );
  }
  return response.json();
}

export type RetryOptions = {
  /** The wait before each retry: its length + 1 is the number of attempts */
  delaysMs?: number[];
  /** Per attempt, reading the response included */
  timeoutMs?: number;
};

/**
 * POSTs the body, retrying on network errors, timeouts and 5xx. A 4xx won't
 * pass on a retry either, so it fails at once.
 *
 * A retry can repeat a request stats has already saved when only the response
 * was lost: use it only for an endpoint that saves a repeat once.
 */
export async function postJsonWithRetry(
  path: string,
  body: unknown,
  { delaysMs = [1_000, 3_000], timeoutMs = 10_000 }: RetryOptions = {},
) {
  const attempts = delaysMs.length + 1;
  for (let attempt = 1; ; attempt++) {
    try {
      return await postJson(path, body, timeoutMs);
    } catch (err) {
      const retryable = !(err instanceof StatsHttpError) || err.status >= 500;
      if (!retryable || attempt === attempts) throw err;

      const delayMs = delaysMs[attempt - 1];
      console.error(
        `POST ${path} failed on attempt ${attempt} of ${attempts} (${err instanceof Error ? err.message : err}), retrying in ${delayMs} ms`,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function postJson(path: string, body: unknown, timeoutMs: number) {
  const response = await fetch(`${STATS_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new StatsHttpError(response.status, await response.text());
  }
  return response.json();
}
