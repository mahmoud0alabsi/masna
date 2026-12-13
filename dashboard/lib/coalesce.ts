/**
 * Wraps an async job so only one run is in flight. Calls made while it runs fold into a single
 * trailing run, so a burst of live events costs two requests, not one per event.
 */
export function coalesce(job: () => Promise<unknown>): () => void {
  let running = false;
  let again = false;
  const go = (): void => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    void job()
      .catch(() => {})
      .finally(() => {
        running = false;
        if (again) {
          again = false;
          go();
        }
      });
  };
  return go;
}
