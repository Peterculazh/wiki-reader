import { postJsonWithRetry, StatsHttpError } from '../src/helper/callStats.ts';

const body = { runId: '6f1c2b0e-3a4d-4c5e-9f60-718293a4b5c6', items: [] };
// No waiting between attempts, except in the test of the delays
const fast = { delaysMs: [0, 0] };

const saved = () =>
  new Response(JSON.stringify({ id: '7' }), {
    status: 201,
    headers: { 'content-type': 'application/json' },
  });
const status = (code: number) => () =>
  new Response('stats error', { status: code });
const networkError = () => {
  throw new TypeError('fetch failed');
};

/** A fake fetch that answers the calls in order, the last answer repeating */
function fakeFetch(...answers: (() => Response)[]) {
  let call = 0;
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    answers[Math.min(call++, answers.length - 1)](),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('postJsonWithRetry', () => {
  beforeEach(() => {
    // The retries log to stderr
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('Should POST the body once when stats saves it', async () => {
    const fetch = fakeFetch(saved);

    await expect(
      postJsonWithRetry('/reports/digests', body, fast),
    ).resolves.toEqual({ id: '7' });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toMatch(/\/reports\/digests$/);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(body);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('Should retry on a network error', async () => {
    const fetch = fakeFetch(networkError, saved);

    await expect(
      postJsonWithRetry('/reports/digests', body, fast),
    ).resolves.toEqual({ id: '7' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([500, 502, 503])('Should retry on %i', async (code) => {
    const fetch = fakeFetch(status(code), saved);

    await expect(
      postJsonWithRetry('/reports/digests', body, fast),
    ).resolves.toEqual({ id: '7' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('Should send the same body on every attempt', async () => {
    const fetch = fakeFetch(networkError, status(503), saved);

    await postJsonWithRetry('/reports/digests', body, fast);

    expect(fetch).toHaveBeenCalledTimes(3);
    for (const [, init] of fetch.mock.calls) {
      expect(JSON.parse(String(init?.body))).toEqual(body);
    }
  });

  it('Should stop after 3 attempts and throw the last error', async () => {
    const fetch = fakeFetch(networkError, status(500), status(503));

    const error = await postJsonWithRetry('/reports/digests', body, fast).catch(
      (err: unknown) => err,
    );

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(error).toBeInstanceOf(StatsHttpError);
    expect((error as StatsHttpError).status).toBe(503);
  });

  it('Should stop after 3 network errors', async () => {
    const fetch = fakeFetch(networkError);

    await expect(
      postJsonWithRetry('/reports/digests', body, fast),
    ).rejects.toThrow('fetch failed');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each([400, 404, 409, 422])('Should never retry %i', async (code) => {
    const fetch = fakeFetch(status(code), saved);

    await expect(
      postJsonWithRetry('/reports/digests', body, fast),
    ).rejects.toThrow(`stats responded with ${code}`);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('Should time out an attempt that hangs, and retry it', async () => {
    // Answers only when the attempt's signal aborts it, like a real fetch
    const fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          );
        }),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(
      postJsonWithRetry('/reports/digests', body, { ...fast, timeoutMs: 20 }),
    ).rejects.toThrow(/timeout|timed out/i);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('Should wait 1 s, then 3 s between attempts by default', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const fetch = fakeFetch(status(503));

    const result = postJsonWithRetry('/reports/digests', body).catch(
      (err: unknown) => err,
    );

    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(2_999);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(3);

    expect(await result).toBeInstanceOf(StatsHttpError);
  });
});
