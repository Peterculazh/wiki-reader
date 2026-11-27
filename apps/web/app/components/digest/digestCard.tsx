// Server Component (no 'use client'): the digest is fetched on the server, where
// STATS_URL is, and only the list with its click handling runs in the browser
import type { ReactNode } from 'react';
import { connection } from 'next/server';
import type { Digest } from '@contracts';
import { Card } from '../card';
import { DigestList, GeneratedAgo } from './digestList';

// null: no digest yet (stats answers 404). 'unavailable': stats is down or failed.
// Never throws: a stats outage must not take the live dashboard down with it
async function getLatestDigest(): Promise<Digest | null | 'unavailable'> {
  try {
    const response = await fetch(
      `${process.env.STATS_URL}/reports/digests/latest`,
      { signal: AbortSignal.timeout(5_000) },
    );
    if (response.status === 404) return null;
    if (!response.ok) return 'unavailable';
    return await response.json();
  } catch {
    return 'unavailable';
  }
}

export async function DigestCard() {
  // Request time only, like /api/status: a build-time "unavailable" would stay in the page
  await connection();
  const digest = await getLatestDigest();

  if (digest === null || digest === 'unavailable') {
    return (
      <DigestShell>
        <p className="text-xs text-[#9AA3B2]">
          {digest === null
            ? "No digest yet: the agent hasn't saved one."
            : "Stats is unreachable, so there's no digest to show."}
        </p>
      </DigestShell>
    );
  }

  return (
    <DigestShell
      hours={digest.hours}
      right={<GeneratedAgo iso={digest.generatedAt} />}
    >
      <DigestList digest={digest} />
      <p className="mt-3 text-[11px] text-[#9AA3B2]">
        {`${digest.skippedPages} pages with too few editors skipped · cost $${digest.costUsd.toFixed(3)}`}
      </p>
    </DigestShell>
  );
}

type DigestShellProps = {
  hours?: number;
  right?: ReactNode;
  children: ReactNode;
};

function DigestShell({ hours, right, children }: DigestShellProps) {
  return (
    <Card className="flex flex-col">
      <div className="mb-2.5 flex flex-col">
        <div className="mb-0.5 flex w-full items-center justify-between">
          <h3 className="text-[15px]">AI digest</h3>
          {right}
        </div>
        <div className="text-xs text-[#9AA3B2]">
          {hours
            ? `Busiest pages of the last ${hours} h, explained by an LLM agent`
            : 'Busiest pages, explained by an LLM agent'}
        </div>
      </div>
      {children}
    </Card>
  );
}
