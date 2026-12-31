'use client';

// A way back into the tour from a page: there only when this build has the example.

import { useEffect, useState, type ReactNode } from 'react';
import { enterExample, hasExample } from '../../lib/exampleMode';

export function TourLink({ children, className }: { children: ReactNode; className: string }) {
  const [example, setExample] = useState(false);
  useEffect(() => void hasExample().then(setExample), []);
  if (!example) return null;
  return (
    <button type="button" className={className} onClick={enterExample}>
      {children}
    </button>
  );
}
