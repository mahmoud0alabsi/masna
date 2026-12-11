import Link from 'next/link';

export function NotFound({ what }: { what?: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col gap-3 py-16 text-center">
      <h1 className="text-lg font-semibold">Nothing here.</h1>
      {what && <p className="text-sm text-dim">{what}</p>}
      <p className="flex justify-center gap-4 text-sm">
        <Link href="/" className="underline underline-offset-2">
          Home
        </Link>
        <Link href="/ledger" className="underline underline-offset-2">
          Ledger
        </Link>
      </p>
    </div>
  );
}
