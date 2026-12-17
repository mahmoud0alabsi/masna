// Loading placeholders shaped like the page that is on its way, so the layout does not jump
// when the data arrives. Screen readers hear the label once.

export type SkeletonLayout = 'list' | 'detail' | 'cards' | 'settings' | 'graph' | 'rows';

const PANEL = 'rounded-xl border border-line bg-panel';

export function Bone({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`sf-bone block ${className}`} />;
}

function Header({ actions = true }: { actions?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-2.5">
        <Bone className="h-7 w-44" />
        <Bone className="h-4 w-80 max-w-[70vw]" />
      </div>
      {actions && <Bone className="h-9 w-28 rounded-lg" />}
    </div>
  );
}

/** Rows inside a panel, each with a title, a line under it and a value on the right. */
export function SkeletonRows({ rows = 5, bare = false }: { rows?: number; bare?: boolean }) {
  const widths = ['w-2/3', 'w-1/2', 'w-3/5', 'w-2/5', 'w-1/2', 'w-3/4', 'w-2/5', 'w-3/5'];
  const list = (
    <ul aria-hidden className="divide-y divide-line">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-4 px-5 py-4">
          <Bone className="size-6 shrink-0 rounded-md" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Bone className={`h-3.5 ${widths[i % widths.length]}`} />
            <Bone className="h-3 w-1/4" />
          </div>
          <Bone className="hidden h-3.5 w-16 md:block" />
        </li>
      ))}
    </ul>
  );
  return bare ? list : <div className={PANEL}>{list}</div>;
}

function Pills() {
  return (
    <div aria-hidden className="flex flex-wrap gap-1.5">
      {['w-24', 'w-20', 'w-16', 'w-20', 'w-14'].map((w, i) => (
        <Bone key={i} className={`h-8 rounded-full ${w}`} />
      ))}
    </div>
  );
}

function StatCards() {
  return (
    <div aria-hidden className="grid gap-4 md:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className={`${PANEL} flex flex-col gap-3 p-5`}>
          <Bone className="h-3.5 w-24" />
          <Bone className="h-8 w-20" />
          <Bone className="h-3 w-32" />
        </div>
      ))}
    </div>
  );
}

function Panel({ lines = 4, className = '' }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden className={`${PANEL} flex flex-col gap-4 p-5 ${className}`}>
      <Bone className="h-4 w-36" />
      {Array.from({ length: lines }, (_, i) => (
        <Bone key={i} className={`h-3.5 ${i % 3 === 2 ? 'w-1/2' : i % 2 ? 'w-4/5' : 'w-full'}`} />
      ))}
    </div>
  );
}

export function Skeleton({ layout = 'list', label = 'Loading', className = '' }: { layout?: SkeletonLayout; label?: string; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={`sf-skeleton flex w-full flex-col gap-5 ${className}`}>
      <span className="sr-only">{label}</span>
      {layout === 'list' && (
        <>
          <Header />
          <Pills />
          <SkeletonRows rows={6} />
        </>
      )}
      {layout === 'rows' && <SkeletonRows rows={4} />}
      {layout === 'cards' && (
        <>
          <Header />
          <StatCards />
          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            <Panel lines={5} />
            <Panel lines={4} />
          </div>
        </>
      )}
      {layout === 'detail' && (
        <>
          <div aria-hidden className="flex flex-col gap-2.5">
            <div className="flex gap-2">
              <Bone className="h-5 w-20 rounded-md" />
              <Bone className="h-5 w-16 rounded-md" />
            </div>
            <Bone className="h-7 w-2/3 max-w-xl" />
          </div>
          <div aria-hidden className={`${PANEL} grid gap-4 p-5 md:grid-cols-4`}>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col gap-2 rounded-lg border border-line p-3">
                <Bone className="h-3 w-16" />
                <Bone className="h-4 w-28" />
                <Bone className="h-3 w-20" />
              </div>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
            <Panel lines={3} />
            <Panel lines={4} />
          </div>
        </>
      )}
      {layout === 'settings' && (
        <>
          <Header actions={false} />
          <div className="grid gap-6 md:grid-cols-[11rem_1fr]">
            <div aria-hidden className="hidden flex-col gap-3 md:flex">
              {['w-20', 'w-28', 'w-24', 'w-16', 'w-20'].map((w, i) => (
                <Bone key={i} className={`h-4 ${w}`} />
              ))}
            </div>
            <div className="flex flex-col gap-5">
              {[0, 1].map((i) => (
                <div key={i} aria-hidden className={`${PANEL} divide-y divide-line`}>
                  <div className="px-5 py-4">
                    <Bone className="h-4 w-28" />
                  </div>
                  {[0, 1, 2].map((j) => (
                    <div key={j} className="grid gap-4 px-5 py-5 md:grid-cols-[1fr_1.4fr]">
                      <div className="flex flex-col gap-2">
                        <Bone className="h-4 w-32" />
                        <Bone className="h-3 w-full" />
                        <Bone className="h-3 w-2/3" />
                      </div>
                      <Bone className="h-9 w-48 rounded-lg" />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      {layout === 'graph' && (
        <>
          <Header actions={false} />
          <div aria-hidden className="flex flex-col gap-6 rounded-xl border border-dashed border-line p-5">
            {[5, 4].map((n, r) => (
              <div key={r} className="flex flex-wrap items-center gap-3">
                {Array.from({ length: n }, (_, i) => (
                  <div key={i} className={`${PANEL} flex h-20 w-36 flex-col justify-center gap-2 rounded-lg px-3`}>
                    <Bone className="h-3 w-12" />
                    <Bone className="h-4 w-20" />
                    <Bone className="h-3 w-24" />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
