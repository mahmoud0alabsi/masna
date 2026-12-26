'use client';

import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import { parseRoute, type Route } from '../lib/route';

/** Empty, except on the website, where the app sits below a path. */
const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

const Shown = createContext<Route | null>(null);

/**
 * Tells the pages inside it which page they are, whatever the address says. The Inbox uses it to
 * show a task's page beside its list while the address stays the Inbox's.
 */
export const RouteOverride = Shown.Provider;

/** The current page from the real browser URL (a reload of /p/web/prs/9 is served the `_` shell). */
export function useRoute(): Route | null {
  const shown = useContext(Shown);
  const pathname = usePathname();
  const [route, setRoute] = useState<Route | null>(null);
  useEffect(() => {
    setRoute(parseRoute(location.pathname.slice(BASE.length)));
  }, [pathname]);
  return shown ?? route;
}
