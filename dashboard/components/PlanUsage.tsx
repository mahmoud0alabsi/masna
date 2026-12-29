'use client';

// What is left of each agent's plan: the header's gauges, and the Usage view of Insights.

import type { UsageAgent, UsageView as Usage } from '@api/types.ts';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { agentName, chipAgents, limitNotice, pace, span, tightest, tone, weekDays, windowState, WINDOW_NAME, type Tone, type WindowState } from '../lib/usage';
import { State } from './State';
import { HoverPopup } from './ui/hover-popup';
import { useApi } from './useApi';
import { useNow } from './useNow';

const CARD = 'flex flex-col rounded-xl bg-sunk px-4 py-3.5 ring-1 ring-inset ring-line';
const FILL: Record<Tone, string> = { ok: 'bg-agent', warn: 'bg-you', bad: 'bg-bad' };
const INK: Record<Tone, string> = { ok: 'text-ink', warn: 'text-you', bad: 'text-bad' };
const STROKE: Record<Tone, string> = { ok: 'var(--agent)', warn: 'var(--you)', bad: 'var(--bad)' };

/** Read again each minute while the page is on screen, so use outside Masna shows too. */
function useUsage() {
  const usage = useApi<Usage>('/api/usage', { runs: true }, { keep: true });
  const { reload } = usage;
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && void reload();
    const timer = setInterval(again, 60_000);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [reload]);
  return usage;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
/** The time, with its weekday when it is not within a day. */
const when = (iso: string, now: number) => (Date.parse(iso) - now < 24 * 3600_000 ? clock(iso) : `${new Date(iso).toLocaleDateString('en-US', { weekday: 'short' })} ${clock(iso)}`);
const planName = (a: UsageAgent) => (a.plan === 'subscription' ? 'Subscription' : 'API key');
const usd = (n: number) => `$${n.toFixed(2)}`;

/** The bar is what is used; the thin line is how far through the window the clock is. */
function Meter({ s, small }: { s: WindowState; small?: boolean }) {
  const label = s.used === null ? 'Reset since the last reading' : `${s.used}% used, ${s.gone}% of the window's time gone`;
  return (
    <span role="img" aria-label={label} title={label} className={`relative block ${small ? 'h-1.5' : 'h-2'}`}>
      <span className="absolute inset-0 overflow-hidden rounded-full bg-line">
        <span className={`block h-full rounded-full ${FILL[tone(s.used)]}`} style={{ width: `${s.used ?? 0}%` }} />
      </span>
      {s.used !== null && <span className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-ink/55" style={{ left: `${s.gone}%` }} />}
    </span>
  );
}

function paceLine(s: WindowState, now: number): { text: string; cls: string } {
  const p = pace(s);
  if (!p) return { text: 'Reset since the last reading. It is read again shortly or at the next run.', cls: 'text-dim' };
  if (p.kind === 'used-up') return { text: `Used up. Back at ${when(s.resetsAt, now)}.`, cls: 'text-bad' };
  if (p.kind === 'early') return { text: 'Too early in the window to project.', cls: 'text-dim' };
  if (p.kind === 'runs-out') return { text: 'At this pace it runs out before the reset.', cls: 'text-you' };
  return { text: `At this pace, about ${p.at}% at the reset.`, cls: 'text-dim' };
}

/** The weekly window's readings as a line, and where they end at this pace. Drawn at its real width. */
function WeekChart({ agent, week, now }: { agent: UsageAgent; week: WindowState; now: number }) {
  const box = useRef<SVGSVGElement>(null);
  const [W, setW] = useState(520);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width || 520));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  const H = 150, L = 34, R = 10, T = 10, B = 22;
  const start = Date.parse(week.resetsAt) - 7 * 24 * 3600_000;
  const points = agent.history.map((h) => ({ day: Math.min(7, Math.max(0, (Date.parse(h.at) - start) / 86400_000)), used: h.used, at: h.at }));
  const x = (d: number) => L + (d / 7) * (W - L - R);
  const y = (p: number) => T + (1 - p / 100) * (H - T - B);
  const last = points.at(-1)!;
  const p = pace(week);
  // The dashed line runs from the last reading to the reset, or to where it reaches 100%.
  const end = p?.kind === 'fits' ? { day: 7, used: p.at } : p?.kind === 'runs-out' && last.used > 0 ? { day: Math.min(7, (last.day * 100) / last.used), used: 100 } : null;
  const stroke = STROKE[tone(last.used)];
  const shown = points[hover ?? points.length - 1] ?? last;
  return (
    <svg ref={box} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${agentName(agent.id)}: weekly use since the last reset, now ${last.used}%`}>
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" />
          <text x={L - 6} y={y(v) + 3.5} textAnchor="end" fontSize="10.5" fill="var(--faint)">{v}%</text>
        </g>
      ))}
      {weekDays(week.resetsAt).map((d, i) => (
        <text key={i} x={x(i + 0.5)} y={H - 6} textAnchor="middle" fontSize="10.5" fill="var(--faint)">{d}</text>
      ))}
      <polyline points={points.map((q) => `${x(q.day)},${y(q.used)}`).join(' ')} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" />
      {end && <line x1={x(last.day)} y1={y(last.used)} x2={x(end.day)} y2={y(end.used)} stroke={stroke} strokeWidth="2" strokeDasharray="4 4" opacity="0.7" />}
      {points.map((q, i) => (
        <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
          <circle cx={x(q.day)} cy={y(q.used)} r="10" fill="transparent">
            <title>{`${q.used}% at ${when(q.at, now)}`}</title>
          </circle>
          {(i === points.length - 1 || hover === i) && <circle cx={x(q.day)} cy={y(q.used)} r="4" fill={stroke} stroke="var(--sunk)" strokeWidth="2" />}
        </g>
      ))}
      <text x={Math.min(W - R - 12, Math.max(L + 12, x(shown.day)))} y={Math.max(9, y(shown.used) - 9)} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--ink)">{shown.used}%</text>
    </svg>
  );
}

function AgentCard({ agent, now }: { agent: UsageAgent; now: number }) {
  const windows = agent.windows.map((w) => windowState(w, now));
  const week = windows.find((w) => w.window === 'week' && w.used !== null);
  const name = agentName(agent.id);
  return (
    <section aria-label={name} className={CARD}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-[15px] font-[550] text-ink">
          {name}
          <span className="ml-2 rounded-md px-1.5 py-0.5 align-[1px] text-[11px] font-normal text-dim ring-1 ring-inset ring-line-2">{planName(agent)}</span>
        </h2>
        {agent.readAt && <span className="text-xs text-dim">read {span(now - Date.parse(agent.readAt))} ago</span>}
      </div>
      {windows.length ? (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-4 py-2 sm:gap-x-6">
            {windows.map((w) => {
              const line = paceLine(w, now);
              return (
                <div key={w.window} className="flex flex-col gap-2">
                  <span className="text-[12.5px] text-dim">{WINDOW_NAME[w.window]} window</span>
                  <span className={`text-[30px] leading-none font-medium tracking-[-0.03em] ${INK[tone(w.used)]}`}>
                    {w.left === null ? '—' : `${w.left}%`}
                    <span className="ml-1.5 text-[13px] font-normal tracking-normal text-dim">left</span>
                  </span>
                  <Meter s={w} />
                  {w.resetsIn && (
                    <span className="mt-1 text-[12.5px] text-ink">
                      Resets in {w.resetsIn} <span className="block text-faint sm:inline"><span className="hidden sm:inline">· </span>{when(w.resetsAt, now)}</span>
                    </span>
                  )}
                  <span className={`text-xs ${line.cls}`}>{line.text}</span>
                </div>
              );
            })}
          </div>
          {week && agent.history.length > 0 && (
            <div className="mt-2 border-t border-line pt-3">
              <p className="mb-1 text-[12.5px] text-dim">This week, % of the weekly limit used</p>
              <WeekChart agent={agent} week={week} now={now} />
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-1 flex-col justify-center gap-2 py-6">
          {agent.plan === 'subscription' ? (
            <p className="max-w-[46ch] text-[13px] text-dim">No reading yet. The limits show here after the next {name} run.</p>
          ) : (
            <>
              <span className="text-[30px] leading-none font-medium tracking-[-0.03em] text-ink">
                {usd(agent.week.usd)}
                <span className="ml-1.5 text-[13px] font-normal tracking-normal text-dim">last 7 days</span>
              </span>
              <p className="max-w-[46ch] text-[13px] text-dim">
                {agent.id === 'opencode' ? 'Masna does not read OpenCode plan limits. This is what its runs cost.' : 'An API key is billed per use, so there is no 5-hour or weekly limit to show.'}
              </p>
            </>
          )}
        </div>
      )}
      <p className="mt-auto border-t border-line pt-2.5 text-xs text-dim">
        Masna, last 7 days: <b className="font-medium text-ink">{agent.week.runs} {agent.week.runs === 1 ? 'run' : 'runs'}</b>, {usd(agent.week.usd)} at API prices
      </p>
    </section>
  );
}

export function UsageView() {
  const { data, error } = useUsage();
  const now = useNow(60_000);
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" layout="insights" />;
  if (!data.agents.length) return <p className="text-[13px] text-dim">Add a project to see the plans its agents use.</p>;
  const notice = limitNotice(data.agents, now);
  return (
    <>
      {notice && (
        <p className="rounded-xl bg-bad-bg px-4 py-3 text-[13px] text-bad">
          {notice.name}&apos;s {notice.window} limit is used up until {when(notice.until, now)}.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.agents.map((a) => <AgentCard key={a.id} agent={a} now={now} />)}
      </div>
      <p className="text-xs text-dim">A bar that goes past its line is being used faster than time is passing. Readings are for your whole account. Claude's are read each minute from Claude Code on this computer while this is open, else from the last run.</p>
    </>
  );
}

function Ring({ used }: { used: number }) {
  const c = 2 * Math.PI * 6;
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 -rotate-90">
      <circle cx="8" cy="8" r="6" fill="none" stroke="var(--line-2)" strokeWidth="3" />
      <circle cx="8" cy="8" r="6" fill="none" stroke={STROKE[tone(used)]} strokeWidth="3" strokeDasharray={`${(c * used) / 100} ${c}`} />
    </svg>
  );
}

/** Top bar: one pill, one gauge for each agent with a plan. A phone shows the one closest to its limit, as its ring alone, and the narrowest none, so the page's title keeps its room. */
export function PlanChip() {
  const { data } = useUsage();
  const now = useNow(60_000);
  const chips = chipAgents(data?.agents ?? [], now);
  if (!data || !chips.length) return null;
  const first = tightest(chips);
  return (
    <HoverPopup
      trigger={
        <button type="button" aria-label={`Agent usage: ${chips.map((c) => `${agentName(c.id)} ${c.used}%`).join(', ')}`} className="flex h-10 min-w-10 shrink-0 items-center justify-center gap-3 whitespace-nowrap max-[360px]:hidden rounded-[10px] bg-panel px-3 max-[430px]:px-0 text-[13px] shadow-card focus-visible:outline-2 focus-visible:outline-masna md:h-[33px]">
          {chips.map((c, i) => (
            <span key={c.id} className={`items-center gap-1.5 ${c.id === first ? 'flex' : 'hidden md:flex'} ${i ? 'md:border-l md:border-line-2 md:pl-3' : ''}`}>
              <Ring used={c.used} />
              <span className={`text-dim max-[430px]:hidden md:hidden lg:inline ${c.backAt ? 'max-md:hidden' : ''}`}>{agentName(c.id).replace(' Code', '')}</span>
              <span className={`font-medium tabular-nums max-[430px]:hidden ${INK[tone(c.used)]}`}>{c.backAt ? `back ${clock(c.backAt).replace(/ [ap]m$/, '')}` : `${c.used}%`}</span>
            </span>
          ))}
        </button>
      }
    >
        <div className="w-[23rem]">
          {data.agents.map((a, i) => (
            <div key={a.id} className={`px-4 py-3 ${i ? 'border-t border-line' : ''}`}>
              <p className="mb-2 flex justify-between gap-3 text-sm font-semibold">
                {agentName(a.id)}
                <span className="text-xs font-normal text-dim">{planName(a)}</span>
              </p>
              {a.windows.length ? (
                a.windows.map((w) => {
                  const s = windowState(w, now);
                  return (
                    <div key={w.window} className="grid grid-cols-[52px_minmax(0,1fr)_36px_78px] items-center gap-2.5 py-1 text-xs">
                      <span className="text-dim">{WINDOW_NAME[w.window]}</span>
                      <Meter s={s} small />
                      <b className={`text-right font-medium tabular-nums ${INK[tone(s.used)]}`}>{s.used === null ? '—' : `${s.used}%`}</b>
                      <span className="text-right text-faint">{s.resetsIn ? `in ${s.resetsIn}` : 'reset'}</span>
                    </div>
                  );
                })
              ) : (
                <p className="text-xs text-dim">{a.plan === 'subscription' ? 'No reading yet.' : `No plan limits. ${usd(a.week.usd)} in the last 7 days.`}</p>
              )}
            </div>
          ))}
          <Link href="/insights?view=usage" className="block border-t border-line bg-sunk px-4 py-2.5 text-right text-xs font-medium text-ink hover:underline">Open Usage ›</Link>
        </div>
    </HoverPopup>
  );
}
