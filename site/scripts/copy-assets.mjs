// Copies the logos and fonts the page uses from the rest of the repo into public/media, so the
// dashboard and the site share one copy of each file. public/media is not committed.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(site, "..");
const out = join(site, "public", "media");

const files = {
  "docs/brand/masna-logo.svg": "masna-logo.svg",
  "docs/brand/masna-logo-on-dark.svg": "masna-logo-on-dark.svg",
  "dashboard/public/brand/icon.svg": "masna-symbol.svg",
};
for (const font of ["Inter", "Geist", "GeistMono"]) {
  files[`dashboard/public/fonts/${font}-latin.woff2`] = `fonts/${font}-latin.woff2`;
  files[`dashboard/public/fonts/OFL-${font}.txt`] = `fonts/OFL-${font}.txt`;
}

rmSync(out, { recursive: true, force: true });
for (const [from, to] of Object.entries(files)) {
  mkdirSync(dirname(join(out, to)), { recursive: true });
  cpSync(join(repo, from), join(out, to));
}
console.log(`Copied ${Object.keys(files).length} files into public/media`);
