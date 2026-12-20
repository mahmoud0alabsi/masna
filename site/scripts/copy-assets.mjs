// Copies the pictures and fonts the page uses from the rest of the repo into public/media, so the
// README, the dashboard and the site share one copy of each file. public/media is not committed.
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
  "dashboard/public/fonts/InstrumentSans-latin.woff2": "fonts/InstrumentSans-latin.woff2",
  "dashboard/public/fonts/JetBrainsMono-latin.woff2": "fonts/JetBrainsMono-latin.woff2",
};
for (const theme of ["light", "dark"]) {
  for (const name of ["showcase", "workflow", "task", "prs", "pr-comments"]) {
    files[`docs/screenshots/${name}-${theme}.png`] = `${name}-${theme}.png`;
  }
  for (const name of ["task-journey", "workflow-presets"]) {
    files[`docs/figures/${name}-${theme}.svg`] = `${name}-${theme}.svg`;
  }
}

rmSync(out, { recursive: true, force: true });
for (const [from, to] of Object.entries(files)) {
  mkdirSync(dirname(join(out, to)), { recursive: true });
  cpSync(join(repo, from), join(out, to));
}
console.log(`Copied ${Object.keys(files).length} files into public/media`);
