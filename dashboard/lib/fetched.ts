// What a view may show for the path it asks for: a result stored for another path
// (the previous task, the previous PR) never leaks into the first render of the next one.

export type Fetched<T> = { path: string | null; data: T | null; error: string | null };

/**
 * `kept` is the answer this path gave the last time it was open, when the caller keeps those: it
 * is shown at once while the fresh answer is on its way, so going back to a page is instant.
 */
export function fetchedFor<T>(f: Fetched<T>, path: string | null, kept: T | null = null): { data: T | null; error: string | null; loading: boolean; /** What shows is the kept answer; the fresh one has not arrived. */ refreshing: boolean } {
  if (f.path !== path) return { data: kept, error: null, loading: Boolean(path) && kept === null, refreshing: Boolean(path) && kept !== null };
  const data = f.data ?? kept;
  return { data, error: f.error, loading: Boolean(path) && data === null && f.error === null, refreshing: false };
}

/** Keeps the latest answer of each path, the most recently used last, and forgets the oldest past `limit`. */
export function remember<T>(kept: Map<string, T>, path: string, data: T, limit: number): void {
  kept.delete(path);
  kept.set(path, data);
  while (kept.size > limit) kept.delete(kept.keys().next().value!);
}
