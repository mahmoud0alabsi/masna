/** Runs `work` after the earlier work under the same key has ended, one at a time. */
export function inTurn<T>(queue: Map<string, Promise<unknown>>, key: string, work: () => Promise<T>): Promise<T> {
  const run = (queue.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
  queue.set(key, run);
  return run;
}
