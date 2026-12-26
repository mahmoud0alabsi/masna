import Link from 'next/link';

export function NotFound({ what }: { what?: string }) {
  return (
    <div className="mx-auto mt-16 flex w-full max-w-md flex-col items-start gap-3 rounded-xl border border-line bg-panel p-6">
      <h1 className="text-xl font-semibold tracking-tight">This page doesn’t exist</h1>
      <p className="text-dim">{what ?? 'The link may be old, or the project or item was removed.'}</p>
      <div className="mt-1 flex gap-2">
        <Link href="/" className="inline-flex h-9 max-md:h-10 items-center rounded-lg bg-main px-3.5 text-[13px] font-medium text-on-main hover:opacity-90">
          Go to projects
        </Link>
        <Link href="/settings#queue" className="inline-flex h-9 max-md:h-10 items-center rounded-lg border border-line-2 bg-panel px-3.5 text-sm font-medium hover:bg-sunk">
          Open the queue
        </Link>
      </div>
    </div>
  );
}
