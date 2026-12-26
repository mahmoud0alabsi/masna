// Loading placeholders, one system: quiet bones in the hairline colour, shaped like the page that
// is on its way and set on the same measures (line boxes, paddings, row heights), so nothing moves
// when the data arrives. A placeholder draws only what is not known yet: never the sidebar, the
// header or a list that is already on screen. It shows after a beat, so a fast load never flashes
// it, and says what is loading once, to a screen reader only.

import type { CSSProperties, ReactNode } from 'react';
import { CANVAS_FRAME_H } from '../lib/canvasView';

/**
 * inbox: the Inbox's groups and rows. task: a task's head, pipeline lanes, tabs and first blocks.
 * table: a filter row and a table (Tasks, pull requests). insights: filters, the four numbers, the
 * chart and the lists. settings: the section list and sections of rows. graph: the workflow.
 * steps: the Get started list. diff: the Changes tab's files and lines. lines: a few lines of text,
 * for a small part of a page.
 */
export type SkeletonLayout = 'inbox' | 'task' | 'table' | 'insights' | 'settings' | 'graph' | 'steps' | 'diff' | 'lines' | OldLayout;
/** The names from before this system, so a page written against them still gets the nearest shape. */
type OldLayout = 'list' | 'detail' | 'cards' | 'rows';
const NOW_CALLED: Record<OldLayout, SkeletonLayout> = { list: 'table', detail: 'task', cards: 'insights', rows: 'inbox' };

export function Bone({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={`sf-bone block ${className}`} style={style} />;
}

/** One line of text: a box as tall as the line it stands for, with the bone in its middle. */
function Line({ box = 16, h = 8, w, className = '' }: { /** The line's height. */ box?: number; /** The bone's height. */ h?: number; w: number | string; className?: string }) {
  return (
    <span aria-hidden className={`flex shrink-0 items-center ${className}`} style={{ height: box }}>
      <Bone style={{ height: h, width: w, maxWidth: '100%' }} />
    </span>
  );
}

/** A surface the page draws around a group of things: the same outline, with nothing in it yet. */
const BOX = 'rounded-xl bg-sunk ring-1 ring-line ring-inset';

/** Rows of a name with a line under it and a value at the right, between hairlines. */
export function SkeletonRows({ rows = 5, bare = false }: { rows?: number; /** Kept for callers; the rows never had a box in this look. */ bare?: boolean }) {
  void bare;
  const widths = ['42%', '30%', '36%', '26%', '34%', '46%'];
  return (
    <ul aria-hidden className="sf-skeleton flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-4 border-b border-line px-2.5 py-3 last:border-b-0">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Line box={18} h={9} w={widths[i % widths.length]} />
            <Line w="22%" />
          </div>
          <Line w={56} className="hidden md:flex" />
        </li>
      ))}
    </ul>
  );
}

function GroupHead({ w, mark }: { w: number; mark?: string }) {
  return (
    <div data-sk={mark} className="flex items-center gap-2 px-2.5 pt-3 pb-[5px]">
      <Bone className="size-[7px] rounded-full" />
      <Line w={w} />
    </div>
  );
}

/** A title line that wraps to a second one where the list is narrow, as the real titles do. */
function Title({ w, w2 }: { w: string; w2: string }) {
  return (
    <div className="flex flex-col">
      <Line box={17.55} h={10} w={w} />
      <Line box={17.55} h={10} w={w2} className="hidden @max-[420px]:flex" />
    </div>
  );
}

/** The Inbox: what needs you (a row with its read bar), the agents' line, what finished. */
function InboxBones({ notice }: { notice: boolean }) {
  return (
    <div aria-hidden className="@container flex flex-col gap-px">
      {notice && (
        <div className="px-2.5 pt-2">
          <Line w={230} />
        </div>
      )}
      <div>
        <GroupHead w={62} mark="needsH" />
        <div data-sk="row1" className="flex items-start gap-2.5 px-2.5 py-[9px]">
          <Bone className="mt-px size-[18px]" />
          <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <div className="flex justify-between gap-2">
              <Line w={104} />
              <Line w={44} />
            </div>
            <Title w="78%" w2="52%" />
            <div className="flex items-center gap-1.5" style={{ height: 20 }}>
              <Line w={70} />
              <Bone className="h-5 w-[62px]" />
              <Line w={44} />
            </div>
            <Bone className="mt-1 h-[3px] w-full rounded-full" />
            <Line w={128} />
          </div>
        </div>
      </div>
      <div>
        <GroupHead w={118} mark="workH" />
        <div className="px-2.5 pt-1 pb-2">
          <Line box={19.5} h={9} w={186} />
        </div>
      </div>
      <div>
        <GroupHead w={92} mark="doneH" />
        <div className="flex flex-col gap-px">
          {(
            [
              ['64%', '30%'],
              ['56%', '22%'],
              ['48%', '36%'],
            ] as const
          ).map(([w, w2]) => (
            <div key={w} data-sk="done" className="flex items-start gap-2.5 px-2.5 py-[9px]">
              <Bone className="mt-px size-[18px]" />
              <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <Title w={w} w2={w2} />
                <div className="flex items-center gap-1.5" style={{ height: 20 }}>
                  <Line w={70} />
                  <Bone className="h-5 w-[76px]" />
                  <Line w={40} />
                  <Line w={44} className="ml-auto" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A task: the trail, the title, its facts, the pipeline as three quiet lanes, the tabs, then the tab's first blocks. */
function TaskBones() {
  return (
    <div aria-hidden className="flex flex-col">
      <div className="border-b border-line xl:px-[26px] xl:pt-4">
        <Line w={250} />
        <div data-sk="h1" className="mt-1.5 mb-2.5 flex max-w-[30ch] flex-col text-[23px] sm:text-[27px]">
          {['92%', '74%', '40%'].map((w, i) => (
            <span key={w} className={`flex h-[1.12em] items-center ${i === 2 ? 'sm:hidden' : ''}`}>
              <Bone className="h-[0.62em]" style={{ width: w }} />
            </span>
          ))}
        </div>
        <div data-sk="meta" className="flex flex-wrap items-center gap-x-3.5 gap-y-[5px]">
          <Bone className="h-5 w-[62px]" />
          {[48, 86, 128, 40].map((w) => (
            <Line key={w} box={20} w={w} />
          ))}
        </div>
        {/* The pipeline: as tall as the real one, and only its three lanes (you, the agents, Masna)
            as thin lines. Which steps a task has is not known yet, so none are drawn. */}
        <div data-sk="pipeline" className="mt-3.5 mb-0.5 flex h-[194px] max-w-[720px] flex-col justify-around py-1">
          {[34, 46, 40].map((w) => (
            <div key={w} className="flex items-center gap-3">
              <Line box={12} h={6} w={w} className="w-12" />
              <span className="h-px flex-1 bg-line" />
            </div>
          ))}
        </div>
        <div data-sk="tabs" className="mt-2.5 flex items-center gap-1.5 pb-2">
          {[64, 84, 104, 72, 122].map((w, i) => (
            <Bone key={w} className={`h-[30px] rounded-lg max-md:h-10 ${i > 2 ? 'max-sm:hidden' : ''}`} style={{ width: w }} />
          ))}
        </div>
      </div>
      <div className="flex max-w-[952px] flex-col gap-[22px] pt-5 pb-7 xl:px-[26px]">
        <div data-sk="why" className="flex flex-col gap-2 rounded-[10px] px-4 py-3.5 ring-1 ring-line ring-inset">
          <Line w={120} />
          <Line box={20} h={10} w="86%" />
          <Line box={20} h={10} w="58%" />
          <Line w={210} />
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex justify-between">
            <Line box={20} h={9} w={84} />
            <Line box={20} w={110} />
          </div>
          <Bone className="h-[3px] w-full rounded-full" />
          <Line w="46%" />
        </div>
        <div className="flex flex-col">
          {['52%', '44%', '60%'].map((w) => (
            <div key={w} className="flex items-center gap-3 border-t border-line py-[11px]">
              <Bone className="size-4" />
              <div className="min-w-0 flex-1">
                <Line box={18} h={9} w={w} />
              </div>
              <Line w={56} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A filter row and a table: the column heads, a group's name, then rows between hairlines. */
function TableBones({ rows = 7 }: { rows?: number }) {
  const cols = 'grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-5 px-2.5 md:grid-cols-[minmax(0,1fr)_25%_5rem_6rem_4.5rem_6rem]';
  const titles = ['58%', '44%', '36%', '62%', '50%', '40%', '54%', '46%'];
  return (
    <div aria-hidden className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <Bone className="h-[30px] w-[178px] rounded-lg" />
        <Bone className="h-[30px] w-full rounded-lg sm:w-52" />
        <Line w={280} className="max-sm:hidden sm:ml-auto" />
      </div>
      <div className="flex flex-col">
        <div className={`${cols} pt-1 pb-1.5`}>
          <Line w={32} />
          <Line w={64} className="hidden md:flex" />
          <Line w={28} className="hidden md:flex" />
          <Line w={64} className="hidden justify-end md:flex" />
          <Line w={30} className="hidden justify-end md:flex" />
          <Line w={48} className="justify-end" />
        </div>
        <div className="flex items-center gap-2 px-2.5 pt-3.5 pb-2">
          <Bone className="size-[7px] rounded-full" />
          <Line box={19} w={72} />
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className={`${cols} h-10 border-b border-line last:border-b-0 max-md:h-[72px]`}>
            <div className="flex min-w-0 items-center gap-2.5">
              <Line w={22} />
              <div className="flex min-w-0 flex-1 flex-col">
                <Line box={20} h={10} w={titles[i % titles.length]} />
                {/* On a phone the row's second line: where the task is. */}
                <Line box={20} w="38%" className="md:hidden" />
              </div>
            </div>
            <Line w="70%" className="hidden md:flex" />
            <Bone className="hidden h-5 w-[58px] md:block" />
            <Line w={30} className="hidden justify-end md:flex" />
            <Line w={40} className="hidden justify-end md:flex" />
            <Line w={50} className="justify-end" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Insights, under its filters (which the page already shows): the four numbers, the chart with the two lists beside it, then the history. */
function InsightsBones() {
  const bars = [0, 34, 0, 0, 0, 0, 92, 8, 12, 0, 14, 0, 8, 8];
  const list = (n: number) => (
    <div className={`${BOX} flex flex-col px-4 py-3.5`}>
      <div className="mb-2 flex justify-between">
        <Line box={20} h={9} w={118} />
        <Line box={20} w={44} />
      </div>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-3" style={{ height: 25 }}>
          <Line w={72 - (i % 3) * 12} className="w-24" />
          <Bone className="h-[3px] flex-1 rounded-full" />
          <Line w={36} />
        </div>
      ))}
    </div>
  );
  return (
    <div aria-hidden className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[96, 112, 104, 108].map((w) => (
          <div key={w} className={`${BOX} flex h-[97px] flex-col px-4 py-[13px]`}>
            <Line box={19} w={w} />
            <Line box={32} h={18} w={58} />
            <Line box={20} w={132} />
          </div>
        ))}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(260px,1fr)]">
        <div className={`${BOX} px-4 py-3.5`}>
          <div className="mb-2 flex justify-between">
            <Line box={20} h={9} w={128} />
            <Line box={20} w={112} />
          </div>
          <div className="flex h-[190px] items-end gap-1 pt-[18px] sm:gap-1.5">
            {bars.map((h, i) => (
              <Bone key={i} className="flex-1 rounded-[3px]" style={{ height: `${Math.max(2, h)}%` }} />
            ))}
          </div>
          <div className="flex justify-between pt-1.5">
            <Line w={40} />
            <Line w={40} />
            <Line w={40} />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {list(6)}
          {list(3)}
        </div>
      </div>
      <div className={`${BOX} px-4 py-3.5`}>
        <div className="mb-2 flex justify-between">
          <Line box={20} h={9} w={52} />
          <Line box={20} w={190} />
        </div>
        <Line box={26} w={64} className="px-2.5" />
        {['46%', '22%', '38%', '52%', '30%', '42%'].map((w) => (
          <div key={w} className="flex items-center gap-5 border-t border-line px-2.5" style={{ height: 37 }}>
            <Line w={34} />
            <Line w={92} className="max-sm:hidden" />
            <Line box={20} h={9} w={w} className="min-w-0 flex-1" />
            <Line w={24} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The content column of a settings page while its values are read: sections as the real ones are
 * set (a rule above, a title, one line about it, then rows of a name, a sentence and a control).
 * The page draws its own frame, title and section list around this, since those need no data.
 */
export function SettingsBones({ rows = 3 }: { /** Rows in each section. */ rows?: number }) {
  const names = [128, 96, 152, 110, 136, 88];
  const controls = [176, 44, 208, 44, 120, 176];
  return (
    <div aria-hidden className="flex min-w-0 flex-col gap-7 text-[13px]">
      {[112, 148, 84].map((title, s) => (
        <div key={title} data-sk="section" className="border-t border-line-2 pt-6">
          <Line box={22.5} h={10} w={title} />
          <Line box={19.5} w={s % 2 ? '44%' : '56%'} className="mt-0.5" />
          <div className="mt-2 flex flex-col divide-y divide-line">
            {Array.from({ length: rows }, (_, r) => {
              const i = s * rows + r;
              return (
                <div key={r} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
                  <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
                    <Line box={19.5} h={9} w={names[i % names.length]} />
                    <Line box={19.5} w={i % 2 ? '58%' : '74%'} />
                  </div>
                  <Bone className={controls[i % controls.length] === 44 ? 'h-5 rounded-full' : 'h-[30px] rounded-md'} style={{ width: controls[i % controls.length] }} />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A whole settings page, for the moment before the page knows which settings it shows: the same
 * two columns as the real one (the section list, 190px wide and a row of pills on a phone, then
 * the content), so neither moves when the real page takes its place.
 */
function SettingsFrameBones({ rows }: { rows?: number }) {
  const items = [92, 108, 56, 112, 64];
  return (
    <div aria-hidden className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[190px_minmax(0,720px)] md:gap-10">
      <div data-sk="nav" className="hidden flex-col md:flex">
        <Line box={18} w={72} className="px-2.5 pb-1" />
        {items.map((w) => (
          <Line key={w} box={31.5} h={9} w={w} className="mb-px px-2.5" />
        ))}
      </div>
      <div data-sk="nav" className="-mx-4 flex gap-1.5 overflow-hidden border-b border-line px-4 py-2 md:hidden">
        {items.map((w) => (
          <Line key={w} box={39.5} h={9} w={w} className="px-[11px]" />
        ))}
      </div>
      <div data-sk="content" className="flex min-w-0 flex-col gap-7 pb-16">
        <div className="flex flex-col gap-1">
          <Line box={25.5} h={11} w={120} />
          <Line box={19.5} w="62%" />
        </div>
        <SettingsBones rows={rows} />
      </div>
    </div>
  );
}

/**
 * The workflow: its line of controls, the empty dotted canvas with a few soft blocks where the
 * graph will be, and the three groups under it. Which steps the project runs is not known yet, so
 * the canvas does not pretend to draw them.
 */
function GraphBones() {
  return (
    <div aria-hidden className="flex min-w-0 flex-col gap-4 xl:flex-1 xl:px-[26px] xl:pt-[18px] xl:pb-7">
      <div className="flex items-center justify-between gap-2.5" style={{ height: 30 }}>
        <Line box={30} w={190} />
        <Bone className="h-[30px] w-[112px] rounded-md" />
      </div>
      <div data-sk="graph" className={`${BOX} hidden shrink-0 flex-col gap-2.5 p-3 md:flex`}>
        <div className="flex items-center justify-between">
          <Bone className="h-[30px] w-[214px] rounded-lg" />
          <Line w={150} />
        </div>
        {/* The canvas's frame, as tall as the real one: its height follows the window only. */}
        <div data-sk="canvas" className={`sf-dots flex ${CANVAS_FRAME_H} items-center justify-center gap-10 rounded-[10px] ring-1 ring-line ring-inset`}>
          {[96, 120, 104, 88].map((w, i) => (
            <Bone key={w} className={`h-10 rounded-[10px] ${i === 3 ? 'max-lg:hidden' : ''}`} style={{ width: w }} />
          ))}
        </div>
      </div>
      <div className="grid shrink-0 items-start gap-4 @4xl:grid-cols-[1.3fr_1fr_1fr] lg:grid-cols-[1.3fr_1fr_1fr]">
        {[4, 4, 2].map((n, i) => (
          <div key={i} className={`${BOX} flex flex-col gap-2 px-4 py-3.5`}>
            <Line box={20} h={9} w={[104, 132, 118][i]} />
            {Array.from({ length: n }, (_, j) => (
              <Line key={j} box={20} w={`${[72, 58, 66, 48][j]}%`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Get started: what is left, the progress, then the steps down their rail. */
function StepsBones({ rows = 6 }: { rows?: number }) {
  const widths = [168, 124, 112, 96, 148, 184, 92];
  return (
    <div aria-hidden className="flex flex-col gap-6">
      <div className="flex flex-col gap-3.5">
        <div className="flex items-center justify-between" style={{ height: 30 }}>
          <Line box={20} h={9} w={256} />
          <Line box={20} w={96} className="max-sm:hidden" />
        </div>
        <div className="flex items-center gap-3">
          <Bone className="h-[3px] max-w-56 flex-1 rounded-full" />
          <Line w={76} />
        </div>
      </div>
      <div className="flex flex-col">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="relative flex gap-3.5 pb-1.5">
            {i < rows - 1 && <span className="absolute top-6 bottom-0 left-3 w-px -translate-x-1/2 bg-line" />}
            <span className="pt-2">
              <Bone className="size-6 rounded-full" />
            </span>
            <div className="flex min-w-0 flex-1 items-center justify-between px-3" style={{ height: 40 }}>
              <Line box={20} h={10} w={widths[i % widths.length]} />
              <Bone className="size-4" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The Changes tab: the files in their groups at the left, a file's name and its lines at the right. */
function DiffBones() {
  const files = [128, 64, 112, 140, 150, 96, 132, 104];
  const lines = [38, 62, 54, 0, 46, 70, 58, 30, 0, 66, 48, 52, 36, 60];
  return (
    <div aria-hidden className="flex min-h-[420px] flex-col md:flex-row">
      <div className="hidden w-[232px] shrink-0 flex-col border-r border-line px-3 py-3 md:flex">
        <Line box={24} w={48} />
        {files.map((w, i) => (
          <div key={i} className="flex items-center gap-2" style={{ height: 26 }}>
            <Bone className="size-2.5 rounded-[3px]" />
            <Line w={w} />
          </div>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line px-4 xl:px-[26px]" style={{ height: 38 }}>
          <Line w={236} />
          <Line w={52} />
          <Line w={56} className="ml-auto" />
        </div>
        <div className="flex flex-col py-2">
          {lines.map((w, i) => (
            <div key={i} className="flex items-center gap-4 px-4 xl:px-[26px]" style={{ height: 20 }}>
              <Line w={22} />
              {w > 0 && <Line w={`${w}%`} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function LinesBones({ rows = 3 }: { rows?: number }) {
  const widths = ['72%', '54%', '64%', '40%'];
  return (
    <div aria-hidden className="flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <Line key={i} box={20} h={9} w={widths[i % widths.length]} />
      ))}
    </div>
  );
}

export function Skeleton({
  layout = 'lines',
  label = 'Loading',
  className = '',
  rows,
  notice = false,
  now = false,
  children,
}: {
  layout?: SkeletonLayout;
  /** Said once to a screen reader; never shown. */
  label?: string;
  className?: string;
  /** How many rows, where the layout has rows. */
  rows?: number;
  /** inbox: room for the one line about setup, when the list will have it. */
  notice?: boolean;
  /** It takes the place of content that already waited (a dimmed pane): show without the beat. */
  now?: boolean;
  /** Bones of the caller's own, in place of a layout. */
  children?: ReactNode;
}) {
  if (layout in NOW_CALLED) layout = NOW_CALLED[layout as OldLayout];
  return (
    <div role="status" className={`sf-skeleton w-full ${now ? 'sf-skeleton-now' : ''} ${className}`}>
      <span className="sr-only">{label}</span>
      {children ??
        (layout === 'inbox' ? (
          <InboxBones notice={notice} />
        ) : layout === 'task' ? (
          <TaskBones />
        ) : layout === 'table' ? (
          <TableBones rows={rows} />
        ) : layout === 'insights' ? (
          <InsightsBones />
        ) : layout === 'settings' ? (
          <SettingsFrameBones rows={rows} />
        ) : layout === 'graph' ? (
          <GraphBones />
        ) : layout === 'steps' ? (
          <StepsBones rows={rows} />
        ) : layout === 'diff' ? (
          <DiffBones />
        ) : (
          <LinesBones rows={rows} />
        ))}
    </div>
  );
}
