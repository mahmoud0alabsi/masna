'use client';

// "What's new": a card above your name when a new version brought notes you have not seen, and the
// dialog it opens. It never opens by itself. The name menu opens the same dialog for the newest release.

import type { ReleaseNotes, ReleasesView } from '@api/types.ts';
import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getJson, postAction } from '../lib/api';
import { cardNote, cardTitle, CHANGELOG_URL, codeParts, releaseLine } from '../lib/releases';
import { useSession } from './LiveProvider';
import { MasnaSymbol } from './MasnaMark';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from './ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

/** The sidebar is drawn twice on a phone: both follow when one marks the notes seen. */
const SEEN = 'masna:releases-seen';
const RING = 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna';

export function useWhatsNew() {
  const { session } = useSession();
  const [data, setData] = useState<ReleasesView | null>(null);
  const [shown, setShown] = useState<ReleaseNotes[] | null>(null);
  const version = session?.version;

  // An engine that was updated under an open page reports a new version: ask again.
  useEffect(() => {
    const load = () => void getJson<ReleasesView>('/api/releases').then(setData, () => {});
    load();
    window.addEventListener(SEEN, load);
    return () => window.removeEventListener(SEEN, load);
  }, [version]);

  const dismiss = useCallback(async () => {
    setData((d) => (d ? { ...d, unseen: [] } : d));
    if (!session) return;
    await postAction('/api/releases/seen', {}, session.csrf);
    window.dispatchEvent(new Event(SEEN));
  }, [session]);

  const unseen = data?.unseen ?? [];
  return {
    unseen,
    latest: data?.latest ?? null,
    shown,
    open: () => setShown(unseen),
    showLatest: () => setShown(unseen.length ? unseen : data?.latest ? [data.latest] : null),
    close: () => {
      setShown(null);
      if (unseen.length) void dismiss();
    },
    dismiss: () => void dismiss(),
  };
}

type News = ReturnType<typeof useWhatsNew>;

/** The factory in its street: plain sheds with three roof teeth each, on both sides of Masna's own. */
function Banner() {
  return (
    <span aria-hidden className="relative flex h-[58px] items-end justify-center bg-masna-bg">
      <svg viewBox="0 0 184 58" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 size-full fill-none stroke-masna/45">
        <path d="M-4 58V36L14 46V36L32 46V36L50 46V58" />
        <path d="M134 58V36L152 46V36L170 46V36L188 46V58" />
      </svg>
      <MasnaSymbol className="relative h-10 w-auto" />
    </span>
  );
}

export function WhatsNewCard({ news, collapsed }: { news: News; collapsed: boolean }) {
  const { unseen } = news;
  if (!unseen.length) return null;
  const label = `${cardNote(unseen)}: ${cardTitle(unseen)}. See what’s new`;
  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" onClick={news.open} aria-label={label} className={`mb-2 grid size-[34px] shrink-0 place-items-center rounded-lg bg-masna-bg ${RING}`}>
            <MasnaSymbol className="h-4 w-auto" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{cardNote(unseen)}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <div className="relative mb-2 shrink-0">
      <button type="button" onClick={news.open} aria-label={label} className={`group block w-full overflow-hidden rounded-[10px] bg-panel text-left shadow-card ${RING}`}>
        <Banner />
        <span className="block px-[11px] pt-[9px] pb-[11px]">
          <span className="block text-[13px] leading-snug font-semibold text-ink">{cardTitle(unseen)}</span>
          <span className="mt-0.5 block text-xs text-dim">{cardNote(unseen)}</span>
          <span className="mt-[9px] grid h-7 place-items-center rounded-[7px] bg-main text-xs font-semibold text-on-main group-hover:opacity-90 max-md:h-10">See what’s new</span>
        </span>
      </button>
      <button type="button" onClick={news.dismiss} aria-label="Dismiss what’s new" className={`absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md text-faint hover:bg-sunk hover:text-ink max-md:size-10 ${RING}`}>
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  );
}

const Note = ({ text }: { text: string }) =>
  codeParts(text).map((p, i) =>
    p.code ? (
      <code key={i} className="code rounded bg-sunk px-1 text-[12px] text-ink">
        {p.text}
      </code>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );

export function WhatsNewDialog({ news }: { news: News }) {
  const { shown } = news;
  return (
    <Dialog open={Boolean(shown)} onOpenChange={(o) => !o && news.close()}>
      <DialogContent className="flex max-h-[min(36rem,calc(100dvh-2rem))] w-[min(30rem,calc(100vw-2rem))] flex-col gap-0 p-0">
        <div className="px-5 pt-5 pb-3">
          <DialogTitle className="text-[17px]">What’s new</DialogTitle>
          <DialogDescription className="sr-only">What changed in the newest versions of Masna</DialogDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-1">
          {shown?.map((r) => (
            <section key={r.version} className="border-t border-line py-3.5 first:border-t-0 first:pt-0">
              <p className="code text-[11.5px] text-faint">{releaseLine(r)}</p>
              {r.title && <h3 className="mt-0.5 text-[14px] font-semibold text-ink">{r.title}</h3>}
              {r.sections.map((s) => (
                <div key={s.heading} className="mt-2.5">
                  <h4 className="text-[12px] font-semibold text-dim">{s.heading}</h4>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-[13px] text-ink marker:text-faint">
                    {s.items.map((item) => (
                      <li key={item}>
                        <Note text={item} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ))}
        </div>
        <DialogFooter className="gap-2 border-t border-line px-5 py-3.5">
          <Button variant="outline" asChild>
            <a href={CHANGELOG_URL} target="_blank" rel="noreferrer">
              All releases
            </a>
          </Button>
          <Button onClick={news.close}>Got it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
