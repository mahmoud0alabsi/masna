'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BASE } from '../lib/base';
import { parseRoute, type Route } from '../lib/route';

/** The current page from the real browser URL (a reload of /p/web/prs/9 is served the `_` shell). */
export function useRoute(): Route | null {
  const pathname = usePathname();
  const [route, setRoute] = useState<Route | null>(null);
  useEffect(() => {
    const p = location.pathname;
    setRoute(parseRoute(p.startsWith(BASE) ? p.slice(BASE.length) : p));
  }, [pathname]);
  return route;
}
