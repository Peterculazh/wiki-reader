import { connection } from 'next/server';

// The browser can't call stats itself: stats sends no CORS headers. So the
// badge asks this route, and the Next server asks stats. STATS_URL has no
// NEXT_PUBLIC_ prefix, so it's read on the server per request, like LIVE_URL.
export async function GET() {
  // Request time only: an answer prerendered by `next build` would stay frozen
  await connection();

  try {
    const response = await fetch(`${process.env.STATS_URL}/reports/status`, {
      // A hung stats must not pile up requests from the polling badge
      signal: AbortSignal.timeout(5_000),
    });
    return Response.json(await response.json(), { status: response.status });
  } catch {
    return Response.json({ message: 'stats is unreachable' }, { status: 502 });
  }
}
