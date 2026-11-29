import { BurstsCard } from './bursts';
import { EditsPerMinuteChart } from './editsPerMinute';
import { BurstsSizeCard } from './topCards/burstsSize';
import { BusiestWikipediaCard } from './topCards/busiestWiki';
import { EditsPerMinuteCard } from './topCards/editsInMin';
import { HumansVSBotsCard } from './topCards/humansVsBots';
import { LiveEditsCard } from './liveEdits';
import { Suspense } from 'react';
import { Card } from './card';
import { DigestCard } from './digest/digestCard';

export function Body() {
  return (
    <div>
      <div className="grid w-full gap-4 sm:grid-cols-2 xl:grid-cols-4 mb-5">
        <EditsPerMinuteCard />
        <HumansVSBotsCard />
        <BurstsSizeCard />
        <BusiestWikipediaCard />
      </div>
      <div className="grid w-full gap-4 xl:grid-cols-3">
        <EditsPerMinuteChart />
        <BurstsCard />
      </div>
      <div className="grid w-full gap-4 xl:grid-cols-3 mt-5">
        <LiveEditsCard />
        {/* Its own boundary: the live cards don't wait for stats */}
        <Suspense
          fallback={
            <Card className="text-xs text-[#9AA3B2]">Loading digest…</Card>
          }
        >
          <DigestCard />
        </Suspense>
      </div>
    </div>
  );
}
