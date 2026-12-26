// Builds the dashboard a visitor can try on the site into site/public/demo: the real dashboard from
// this repo, answers recorded from the real engine, and browser.js between the two.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordAll } from "./record.ts";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const dashboard = join(repo, "dashboard");
const out = join(repo, "site/public/demo");
const base = `${(process.env.SITE_BASE ?? "/masna").replace(/\/$/, "")}/demo`;

// A folder of its own, so the dashboard the engine serves (dashboard/out) is left alone.
const built = ".next-site";
execFileSync(process.execPath, [join(repo, "node_modules/next/dist/bin/next"), "build"], {
  cwd: dashboard,
  env: { ...process.env, NEXT_PUBLIC_BASE_PATH: base, MASNA_DIST_DIR: built },
  stdio: "inherit",
});

const recording = await recordAll();

// Next adds the base path to its own files, but not to the fonts and pictures the app names itself.
const script = readFileSync(new URL("browser.js", import.meta.url), "utf8")
  .replace(/^\/\/.*\n/gm, "")
  .replace("%BASE%", base)
  .replace("%NOW%", String(recording.now));
const inBase = (text: string) => text.replace(/(["'(\\]|&quot;)\/(fonts|brand)\//g, `$1${base}/$2/`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(dashboard, built), out, { recursive: true });
for (const file of readdirSync(out, { recursive: true, encoding: "utf8" })) {
  if (![".html", ".css", ".txt", ".js"].includes(extname(file))) continue;
  const path = join(out, file);
  const text = inBase(readFileSync(path, "utf8"));
  writeFileSync(path, extname(file) === ".html" ? text.replace("<head>", () => `<head><script>${script}</script>`) : text);
}
writeFileSync(join(out, "answers.json"), JSON.stringify(recording));
if (!existsSync(join(out, "p/_/inbox.html"))) throw new Error("The dashboard's inbox page is missing from the build.");
console.log(`The example dashboard is in site/public/demo, to be served at ${base}`);
