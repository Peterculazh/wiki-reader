'use client';

import { useState } from 'react';
import type { Digest, DigestCategory, DigestItem } from '@contracts';
import { ExternalLink, XIcon } from 'lucide-react';
import { Sheet, SheetClose, SheetContent } from '@/components/ui/sheet';
import { ago, useNow } from '@/app/use-now';
import { cn } from '@/lib/utils';
import { Card } from '../card';

type Chip = { label: string; className: string };

// The order here is the order in the list: events first, then the rest,
// "nothing unusual" last. Failed investigations go after all of them
const CATEGORY: Record<DigestCategory, Chip> = {
  edit_war: { label: 'Edit war', className: 'bg-rose-950 text-rose-300' },
  vandalism_reverted: {
    label: 'Vandalism reverted',
    className: 'bg-orange-950 text-orange-300',
  },
  news_or_event: {
    label: 'News or event',
    className: 'bg-[#16233F] text-[#9DBBFF]',
  },
  unclear: { label: 'Unclear', className: 'bg-amber-950 text-amber-300' },
  bots: { label: 'Bots', className: 'bg-violet-950 text-violet-300' },
  single_author: {
    label: 'Single author',
    className: 'bg-[#1E2330] text-[#C9D1DD]',
  },
  no_unusual_activity: {
    label: 'Nothing unusual',
    className: 'bg-[#1E2330] text-[#9AA3B2]',
  },
};

const FAILED: Chip = {
  label: 'Failed',
  className: 'bg-[#1E2330] text-[#9AA3B2]',
};

const ORDER = Object.keys(CATEGORY);

function rank(item: DigestItem) {
  const index = item.verdict ? ORDER.indexOf(item.verdict.category) : -1;
  return index === -1 ? ORDER.length : index;
}

// The items come from jsonb written by the agent: a category added there later
// shows as its raw name instead of breaking the dashboard
function chip(item: DigestItem): Chip {
  if (!item.verdict) return FAILED;
  return (
    CATEGORY[item.verdict.category] ?? {
      label: item.verdict.category,
      className: 'bg-[#1E2330] text-[#C9D1DD]',
    }
  );
}

const muted = (item: DigestItem) =>
  !item.verdict || item.verdict.category === 'no_unusual_activity';

// Language Wikipedias only (ukwiki → uk.wikipedia.org): the wikis the agent covers
function articleUrl({ wiki, title }: DigestItem) {
  const host = `${wiki.replace(/wiki$/, '')}.wikipedia.org`;
  return `https://${host}/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}`;
}

const when = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

const CHIP = 'shrink-0 rounded-[6px] px-1.75 py-0.5 text-xs';
const WIKI_CHIP = 'rounded-[6px] bg-[#1E2330] px-1.75 py-0.5 text-[#C9D1DD]';

export function GeneratedAgo({ iso }: { iso: string }) {
  const now = useNow();
  return (
    <span className="ml-2 text-xs text-[#9AA3B2]">
      {now === null ? '…' : ago(iso, now)}
    </span>
  );
}

export function DigestList({ digest }: { digest: Digest }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<DigestItem | null>(null);
  // sort() is stable: within one category the agent's order (by edits) stays
  const items = [...digest.items].sort((a, b) => rank(a) - rank(b));

  if (items.length === 0) {
    return (
      <p className="text-xs text-[#9AA3B2]">
        The agent found no pages busy enough to look into.
      </p>
    );
  }

  return (
    <>
      <ul className="flex flex-col gap-2.5">
        {items.map((item) => (
          <li key={`${item.wiki}:${item.title}`}>
            <button
              type="button"
              onClick={() => {
                setSelected(item);
                setOpen(true);
              }}
              className={cn(
                'w-full rounded-[10px] border border-[#1F232C] bg-[#151821] px-3.5 py-3 text-left hover:border-[#3A4A6B]',
                muted(item) && 'opacity-60',
              )}
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold text-[#E7E9EE]">
                  {item.title}
                </span>
                <span className={cn(CHIP, chip(item).className)}>
                  {chip(item).label}
                </span>
              </div>
              <div className="flex items-center text-xs text-[#9AA3B2]">
                <span className={WIKI_CHIP}>{item.wiki}</span>
                <span className="mx-1">·</span>
                <span>{item.authors} editors</span>
                <span className="mx-1">·</span>
                <span>{item.edits} edits</span>
              </div>
              <p className="mt-1.5 line-clamp-2 text-xs text-[#9AA3B2]">
                {item.verdict?.summary ?? 'The investigation failed.'}
              </p>
            </button>
          </li>
        ))}
      </ul>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-120"
          showCloseButton={false}
        >
          {selected && <DigestDetails item={selected} digest={digest} />}
        </SheetContent>
      </Sheet>
    </>
  );
}

function DigestDetails({ item, digest }: { item: DigestItem; digest: Digest }) {
  const { verdict } = item;

  return (
    <div className="flex flex-col overflow-y-auto p-6">
      <div className="mb-1.5 flex items-center justify-between">
        <div className="text-xs font-medium uppercase text-[#9AA3B2]">
          AI digest
        </div>
        <SheetClose
          render={
            <button className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#262B36] bg-[#151821] text-[#C9D1DD]" />
          }
        >
          <XIcon className="size-4" />
          <span className="sr-only">Close</span>
        </SheetClose>
      </div>

      <div className="mb-1 text-2xl font-semibold tracking-tighter">
        {item.title}
      </div>
      <div className="mb-3 flex items-center gap-2 text-xs">
        <span className={WIKI_CHIP}>{item.wiki}</span>
        <a
          href={articleUrl(item)}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 text-[#9DBBFF] hover:underline"
        >
          Open the article
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className={cn(CHIP, chip(item).className)}>
          {chip(item).label}
        </span>
        {verdict && (
          <span className="text-xs text-[#9AA3B2]">
            confidence: {verdict.confidence}
          </span>
        )}
      </div>

      <div className="mb-4 grid grid-cols-3 gap-2.5">
        <Stat label="Editors" value={item.authors} />
        <Stat label="Edits" value={item.edits} />
        <Stat label="Window" value={`${digest.hours} h`} />
      </div>

      {verdict ? (
        <>
          <p className="mb-4 text-sm leading-relaxed text-[#C9D1DD]">
            {verdict.summary}
          </p>
          {item.topAuthors && item.topAuthors.length > 0 && (
            <TopAuthors authors={item.topAuthors} />
          )}
          <div className="mb-1 text-sm font-semibold">Evidence</div>
          <ul className="flex flex-col divide-y divide-[#171A22]">
            {verdict.evidence.map((line, i) => (
              <li key={i} className="py-2.5 text-[13px] text-[#C9D1DD]">
                {line}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-[#9AA3B2]">
          The investigation failed: {item.error}
        </p>
      )}

      <div className="mt-4 text-xs text-[#9AA3B2]">
        {`Generated ${when.format(new Date(digest.generatedAt))}`}
        {digest.dataUntil &&
          ` · data until ${when.format(new Date(digest.dataUntil))}`}
      </div>
    </div>
  );
}

// Who made the edits in the digest window: the numbers behind single_author
// and news_or_event, with each author's share of all edits as a bar
function TopAuthors({
  authors,
}: {
  authors: NonNullable<DigestItem['topAuthors']>;
}) {
  return (
    <div className="mb-4">
      <div className="mb-2 text-sm font-semibold">Top authors</div>
      <ul className="flex flex-col gap-2.5">
        {authors.map((author) => (
          <li key={author.author} className="text-[13px]">
            <div className="mb-1 flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1.5 text-[#C9D1DD]">
                <span className="truncate">{author.author}</span>
                {author.bot && (
                  <span className="shrink-0 rounded-[6px] bg-violet-950 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-violet-300">
                    bot
                  </span>
                )}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-[#9AA3B2]">
                {`${author.edits} ${author.edits === 1 ? 'edit' : 'edits'} · ${Math.round(author.share * 100)}%`}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#1E2330]">
              <div
                className="h-1.5 rounded-full bg-[#9DBBFF]"
                style={{ width: `${author.share * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <Card>
      <div className="flex flex-col">
        <span className="text-xs text-[#9AA3B2]">{label}</span>
        <span className="text-2xl">{value}</span>
      </div>
    </Card>
  );
}
