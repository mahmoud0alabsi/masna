// What a view may show for the path it asks for: a result stored for another path
// (the previous task, the previous PR) never leaks into the first render of the next one.

export type Fetched<T> = { path: string | null; data: T | null; error: string | null };

export function fetchedFor<T>(f: Fetched<T>, path: string | null): { data: T | null; error: string | null; loading: boolean } {
  if (f.path !== path) return { data: null, error: null, loading: Boolean(path) };
  return { data: f.data, error: f.error, loading: Boolean(path) && f.data === null && f.error === null };
}
