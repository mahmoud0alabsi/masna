// Records what the engine answers for the example project, in every state a visitor can bring it to.
// The page in browser.js then plays the answers back, so the dashboard on the site needs no server.
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { readDashboardKey, signInLink } from "../../src/dashboard-key.ts";
import { openDb } from "../../src/db.ts";
import { suggestWorkers, workerWarnings } from "../../src/machine.ts";
import { STOPPED } from "../../src/tasks/runs.ts";
import { startGitHub } from "./github.ts";

const run = promisify(execFile);
const here = fileURLToPath(new URL(".", import.meta.url));
export const clock = ["--no-warnings", "--import", pathToFileURL(join(here, "clock.ts")).href];

/** A recorded answer without the folder it was recorded in. In JSON text its backslashes are doubled. */
export const hideHome = (text: string, home: string) => text.replaceAll(JSON.stringify(home).slice(1, -1), "~/.masna");

/** What a visitor can do with each task that waits for them. The first is how it starts. */
export const choices = [
  ["waiting", "merged", "sent-back"], // task 5, PR 42
  ["waiting", "merged", "sent-back"], // task 6, PR 44
  ["waiting", "building", "planning"], // task 7, a plan
];
const states = choices[0].flatMap((a) => choices[1].flatMap((b) => choices[2].map((c) => [a, b, c])));

const project = "projects/budget-app";
const tasks = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const prs = [41, 42, 43, 44, 45, 46];
const periods = ["week", "month", "quarter", "year", "all"];
const paths = [
  "session",
  "projects",
  "tasks",
  "setup",
  "setup/work",
  "queue",
  "queue/counts",
  "factory",
  "ledger",
  "spend",
  "usage",
  `setup/policy?project=budget-app`,
  `projects/budget-app/files/policy`,
  `projects/budget-app/files/rules`,
  ...["orchestration", "tasks", "pipeline", "rules", "memory", "settings", "prs"].map((name) => `${project}/${name}`),
  ...["open", "merged", "closed", "all"].map((filter) => `${project}/prs?filter=${filter}`),
  ...periods.flatMap((period) => [`insights?period=${period}`, `insights?period=${period}&project=budget-app`]),
  // A task page asks by the number in its project first, then by id.
  ...tasks.flatMap((id) => [`${project}/tasks/${id}`, `tasks/${id}`, `tasks/${id}/diff`]),
  ...prs.flatMap((pr) => [`${project}/prs/${pr}`, `${project}/prs/${pr}/diff`]),
];

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });

/** Leaves out what belongs to the computer that recorded it, and shows a setup that is done. */
function tidy(path: string, text: string, home: string): string {
  const body = JSON.parse(hideHome(text, home));
  if (path === "session") Object.assign(body, { csrf: "example", authed: false });
  if (path === "factory") body.serve.pollSeconds = 60;
  if (path === "queue") {
    body.machine = { cpus: 12, memoryGb: 32, docker: { cpus: 12, memoryGb: 28 } };
    body.suggested = suggestWorkers(body.machine, body.settings);
    body.warnings = workerWarnings(body.machine, body.settings);
  }
  // The engine asks this computer's Claude how much of its plan is used: that is nobody's example.
  if (path === "usage") for (const agent of body.agents) Object.assign(agent, { readAt: null, windows: [], history: [] });
  if (path === "setup") {
    body.ok = body.ready = true;
    body.checks = body.checks
      .filter((check: { id: string; status: string }) => check.status === "ok" || check.id === "docker")
      .map((check: { id: string; line: string }) =>
        check.id === "docker" ? { id: "docker", project: "-", status: "ok", line: "Docker is running." } : check,
      );
  }
  return JSON.stringify(body);
}

/** The engine that was recorded had no agents at work, but the example's tasks do. */
function showAgents(answers: Record<string, string>): void {
  const agents = tasks.flatMap((id) => {
    const { task, runs } = JSON.parse(answers[`tasks/${id}`]);
    const run = runs.find((r: { endedAt: string | null }) => r.endedAt === null);
    return run
      ? [
          {
            runId: run.id,
            project: task.project,
            taskId: id,
            title: task.title,
            role: run.role,
            runner: run.runner,
            startedAt: run.startedAt,
          },
        ]
      : [];
  });
  answers.queue = JSON.stringify({ ...JSON.parse(answers.queue), agents });
  answers["queue/counts"] = JSON.stringify({ ...JSON.parse(answers["queue/counts"]), agents: agents.length });
}

async function record(state: string[], now: number): Promise<Record<string, string>> {
  const home = mkdtempSync(join(tmpdir(), "masna-demo-"));
  const env = {
    ...process.env,
    DEMO_NOW: String(now),
    DEMO_TOKEN: "example",
    CLAUDE_CODE_OAUTH_TOKEN: "example",
    MASNA_HOME: home,
    MASNA_USER: "sam@example.com",
  };
  const github = await startGitHub(home);
  const port = await freePort();
  try {
    await run(process.execPath, [...clock, join(here, "seed.ts"), home, github.url, ...state], { env });
    const engine = spawn(process.execPath, [...clock, join(here, "../../src/cli.ts"), "serve", "--poll", "0", "--port", String(port)], {
      env,
      stdio: "ignore",
    });
    try {
      const origin = `http://127.0.0.1:${port}`;
      for (let tries = 0; !(await fetch(`${origin}/healthz`).catch(() => null))?.ok; tries++) {
        if (tries > 100) throw new Error("The engine did not start.");
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      // A starting engine ends the runs it finds open, as left over from a crash. The example's agents
      // are meant to be at work, so open them again.
      const db = await openDb(home);
      await db.query("UPDATE agent_runs SET ended_at = NULL, summary = '' WHERE summary = $1", [STOPPED]);
      await db.close();
      // The engine asks for a sign-in: the same link `masna open` prints.
      const signedIn = await fetch(signInLink(origin, readDashboardKey(home)!), { redirect: "manual" });
      const cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
      const get = (path: string) => fetch(`${origin}/api/${path}`, { headers: { cookie } });
      const answers: Record<string, string> = {};
      const keep = async (path: string) => {
        const answer = await get(path);
        if (answer.ok) answers[path] = tidy(path, await answer.text(), home);
        return answer.ok;
      };
      await Promise.all(paths.map(keep));
      // The runs of a task, once it is known which it has.
      const runs = tasks.flatMap((id) =>
        (JSON.parse(answers[`tasks/${id}`]).runs as { id: number }[]).map((r) => `tasks/${id}/runs/${r.id}/events?after=0`),
      );
      await Promise.all(runs.map(keep));
      showAgents(answers);
      return answers;
    } finally {
      // Windows keeps the database locked until the engine is gone, and the folder is removed next.
      const gone = engine.exitCode === null && engine.signalCode === null ? once(engine, "exit") : null;
      engine.kill();
      await gone;
    }
  } finally {
    github.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}

export interface Recording {
  now: number;
  /** Every different answer once. */
  bodies: string[];
  /** For each path, which answer it gives in each state; one number when it is always the same. */
  answers: Record<string, number | (number | null)[]>;
}

export async function recordAll(now = Date.now()): Promise<Recording> {
  const recorded: Record<string, string>[] = [];
  let next = 0;
  const worker = async () => {
    while (next < states.length) {
      const i = next++;
      recorded[i] = await record(states[i], now);
    }
  };
  await Promise.all([1, 2, 3, 4].map(worker));

  const bodies: string[] = [];
  const known = new Map<string, number>();
  const number = (body: string | undefined) => {
    if (body === undefined) return null;
    if (!known.has(body)) known.set(body, bodies.push(body) - 1);
    return known.get(body)!;
  };
  const answers: Recording["answers"] = {};
  for (const path of new Set(recorded.flatMap(Object.keys))) {
    const list = recorded.map((state) => number(state[path]));
    answers[path] = list.every((n) => n === list[0]) ? list[0]! : list;
  }
  return { now, bodies, answers };
}
