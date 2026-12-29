'use client';

// A card for a header button: it shows on hover, and a click keeps it open until a click outside,
// Escape, or one of its links. The same surface as menus.

import * as React from 'react';
import { Popover as P } from 'radix-ui';

export function HoverPopup({ trigger, children, enabled = true }: { trigger: React.ReactElement; children: React.ReactNode; enabled?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const pinned = React.useRef(false);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const close = () => {
    clearTimeout(timer.current);
    pinned.current = false;
    setOpen(false);
  };
  const hover = (on: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    clearTimeout(timer.current);
    if (on) timer.current = setTimeout(() => setOpen(true), 150);
    else if (!pinned.current) timer.current = setTimeout(() => setOpen(false), 120);
  };
  return (
    <P.Root open={open && enabled} onOpenChange={(o) => !o && close()}>
      <P.Trigger
        asChild
        onPointerEnter={hover(true)}
        onPointerLeave={hover(false)}
        onClick={(e) => {
          // Radix would toggle: a click on a card shown by hover keeps it instead.
          e.preventDefault();
          clearTimeout(timer.current);
          if (pinned.current) return close();
          pinned.current = true;
          setOpen(true);
        }}
      >
        {trigger}
      </P.Trigger>
      <P.Portal>
        <P.Content
          align="end"
          sideOffset={8}
          onPointerEnter={hover(true)}
          onPointerLeave={hover(false)}
          // A card that only a hover opened leaves the keyboard where it was.
          onOpenAutoFocus={(e) => !pinned.current && e.preventDefault()}
          onCloseAutoFocus={(e) => !pinned.current && e.preventDefault()}
          onClick={(e) => (e.target as HTMLElement).closest('a') && close()}
          className="z-50 overflow-hidden rounded-lg bg-panel text-ink shadow-pop outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
        >
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
