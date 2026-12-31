// Puts the recording of the example project into the built dashboard, for the first-launch tour
// (dashboard/lib/exampleMode.ts). `npm run dashboard:build` runs it after the dashboard's build.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { recordAll } from "./record.ts";

const out = fileURLToPath(new URL("../../dashboard/out/example/", import.meta.url));
mkdirSync(out, { recursive: true });
writeFileSync(`${out}answers.json`, JSON.stringify(await recordAll()));
console.log("The example project is in dashboard/out/example");
