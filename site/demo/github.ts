// A tiny stand-in for GitHub's API: just the reads Masna makes for the example project.
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { GATE_CHECK } from "../../src/names.ts";

interface Facts {
  url: string;
  title: string;
  baseSha: string;
  headSha: string;
  headRef: string;
  createdAt: string;
  additions: number;
  deletions: number;
  files: { path: string; status: string; additions: number; deletions: number }[];
}

const policy = readFileSync(new URL("../../examples/policy.yml", import.meta.url));
const repo = { full_name: "you/budget-app" };

/** Answers from the example's own ledger in `home`, so both always agree. Resolves to the address. */
export function startGitHub(home: string): Promise<{ url: string; close: () => void }> {
  const facts = (pr: number): Facts | null => {
    const db = new DatabaseSync(`${home}/ledger.db`, { readOnly: true });
    try {
      const row = db.prepare("SELECT facts FROM decisions WHERE pr = ?").get(pr) as { facts: string } | undefined;
      return row ? JSON.parse(row.facts) : null;
    } finally {
      db.close();
    }
  };

  const answer = (path: string, accept: string): unknown => {
    if (path === "" || path === "/") return { default_branch: "main", permissions: { push: true } };
    // What Masna asks of the branch before it merges anything by itself.
    if (path.startsWith("/rules/branches/"))
      return [
        {
          type: "required_status_checks",
          parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: GATE_CHECK }] },
        },
      ];
    if (path.includes("check-runs"))
      return {
        total_count: 1,
        check_runs: [{ id: 1, name: "check", status: "completed", conclusion: "success", app: { slug: "github-actions" } }],
      };
    if (path.includes("/status")) return { state: "success", statuses: [] };
    if (/contents\/\.masna(\/|%2F)policy/.test(path)) return { type: "file", encoding: "base64", content: policy.toString("base64") };
    const [, number, part] = /^\/pulls\/(\d+)(\/\w+)?/.exec(path) ?? [];
    if (!number) return path.startsWith("/pulls") ? [] : null;

    const pr = facts(Number(number));
    if (!pr) return null;
    if (part === "/files")
      return /page=[2-9]/.test(path)
        ? []
        : pr.files.map((f) => ({ filename: f.path, status: f.status, additions: f.additions, deletions: f.deletions }));
    if (part) return [];
    if (accept.includes("diff")) {
      const diff = new URL(`changes/${number}.diff`, import.meta.url);
      return existsSync(diff) ? readFileSync(diff, "utf8") : "";
    }
    return {
      number: Number(number),
      html_url: pr.url,
      title: pr.title,
      user: { login: "masna-bot[bot]", type: "Bot" },
      state: "open",
      draft: false,
      mergeable: true,
      base: { ref: "main", sha: pr.baseSha, repo },
      head: { ref: pr.headRef, sha: pr.headSha, repo },
      created_at: pr.createdAt,
      labels: [],
      additions: pr.additions,
      deletions: pr.deletions,
      changed_files: pr.files.length,
    };
  };

  const server = http.createServer((req, res) => {
    const body = req.method === "GET" ? answer((req.url ?? "").replace(`/repos/${repo.full_name}`, ""), req.headers.accept ?? "") : null;
    const text = typeof body === "string";
    res.writeHead(body === null ? 404 : 200, { "content-type": text ? "text/plain" : "application/json" });
    res.end(text ? body : JSON.stringify(body ?? { message: "Not Found" }));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() });
    });
  });
}
