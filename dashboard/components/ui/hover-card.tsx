'use client';

// A card that opens on hover or keyboard focus, for a summary next to a link. Same surface as menus.

import * as React from 'react';
import { HoverCard as P } from 'radix-ui';
import { cn } from '@/lib/utils';

export const HoverCard = ({ openDelay = 150, closeDelay = 100, ...props }: React.ComponentProps<typeof P.Root>) => <P.Root openDelay={openDelay} closeDelay={closeDelay} {...props} />;
export const HoverCardTrigger = P.Trigger;

export function HoverCardContent({ className, align = 'end', sideOffset = 8, ...props }: React.ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-50 overflow-hidden rounded-xl border border-line bg-panel text-ink shadow-xl shadow-black/30 outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
          className,
        )}
        {...props}
      />
    </P.Portal>
  );
}
