'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

type DataStatus = { dataUntil: string | null; minutesBehind: number | null };
type Tone = 'checking' | 'fresh' | 'behind';

// The dashboard shows Wikipedia "as it is being edited", so only a few minutes
// of lag count as current. The agent allows 60: a 12-hour digest can wait an hour
const FRESH_MINUTES = 5;
const BEHIND_POLL_MS = 60_000;
const FRESH_POLL_MS = 5 * 60_000;
const CHECK_COOLDOWN_MS = 15_000;

const TONE_CLASSES: Record<Tone, string> = {
  checking: 'border-[#262B36] bg-[#151821] text-[#9AA3B2]',
  fresh: 'border-emerald-900 bg-emerald-950 text-emerald-300',
  behind: 'border-amber-900 bg-amber-950 text-amber-300',
};

const DOT_CLASSES: Record<Tone, string> = {
  checking: 'bg-[#9AA3B2]',
  fresh: 'bg-emerald-400',
  behind: 'bg-amber-400',
};

// null: stats couldn't be reached
async function fetchStatus(): Promise<DataStatus | null> {
  try {
    const response = await fetch('/api/status');
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

// status: undefined while there's no answer yet, null when stats couldn't be reached
function describe(status: DataStatus | null | undefined): {
  tone: Tone;
  label: string;
} {
  if (status === undefined) return { tone: 'checking', label: 'checking…' };
  if (status === null) return { tone: 'behind', label: 'stats unreachable' };

  const { minutesBehind } = status;
  if (minutesBehind === null) return { tone: 'behind', label: 'no data yet' };
  if (minutesBehind <= FRESH_MINUTES) {
    return { tone: 'fresh', label: 'up to date' };
  }

  const lag =
    minutesBehind < 60
      ? `${minutesBehind} min`
      : `${Math.floor(minutesBehind / 60)} h`;
  return { tone: 'behind', label: `${lag} behind` };
}

export function DataFreshness({ className }: { className?: string }) {
  const [status, setStatus] = useState<DataStatus | null | undefined>(
    undefined,
  );
  const [coolingDown, setCoolingDown] = useState(false);

  // Each answer schedules the next check: in a minute while the data is behind,
  // in 5 minutes once it's fresh. A new request starts only after the previous
  // one has finished, so a slow stats never gets several at once
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;

    async function check() {
      const next = await fetchStatus();
      if (stopped) return; // the component is gone, don't schedule more
      setStatus(next);
      const fresh = describe(next).tone === 'fresh';
      timer = setTimeout(check, fresh ? FRESH_POLL_MS : BEHIND_POLL_MS);
    }

    // The first check goes through a timer too: state updates should come from
    // callbacks, not from the effect's body (react-hooks/set-state-in-effect)
    timer = setTimeout(check, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  async function checkNow() {
    setCoolingDown(true);
    setTimeout(() => setCoolingDown(false), CHECK_COOLDOWN_MS);
    setStatus(await fetchStatus());
  }

  const { tone, label } = describe(status);

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <span
        title={
          status?.dataUntil
            ? `Includes edits up to ${new Date(status.dataUntil).toLocaleString()}`
            : undefined
        }
        className={cn(
          'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium',
          TONE_CLASSES[tone],
        )}
      >
        <span className={cn('size-2 rounded-full', DOT_CLASSES[tone])} />
        Reports: {label}
      </span>

      {tone === 'behind' && (
        <button
          type="button"
          onClick={checkNow}
          disabled={coolingDown}
          aria-label="Check again"
          title={coolingDown ? 'Wait a few seconds' : 'Check again'}
          className="inline-flex size-7 items-center justify-center rounded-full border border-[#262B36] bg-[#151821] text-[#9AA3B2] hover:bg-[#1E2330] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RefreshCw className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}
