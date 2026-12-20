// Masna's version: package.json's, which `npm run release` bumps and tags. The Docker image sets
// MASNA_VERSION to what it was built as (the release, or the version and commit for :edge).
import fs from 'node:fs';

export const VERSION: string = (() => {
  if (process.env.MASNA_VERSION) return process.env.MASNA_VERSION;
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? 'unknown';
  } catch {
    return 'unknown';
  }
})();
