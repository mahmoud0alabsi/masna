'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { parseRoute, type Route } from '../lib/route';

/** The current page from the real browser URL (a reload of /p/web/prs/9 is served the `_` shell). */
export function useRoute(): Route | null {
  const pathname = usePathname();
  const [route, setRoute] = useState<Route | null>(null);
  useEffect(() => {
    setRoute(parseRoute(location.pathname));
  }, [pathname]);
  return route;
}
