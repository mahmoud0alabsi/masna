// Serves the dashboard app: Next.js exported to static files in dashboard/out. Dynamic routes
// are exported once with the placeholder segment `_`, so a reload of /app/p/web/prs/9 gets the
// shell at out/p/_/prs/_.html and the app reads the real ids from the URL.

import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';

export const APP_BASE = '/app';

export function appOutDir(): string {
  return process.env.FACTORY_DASHBOARD_OUT || path.join(import.meta.dirname, '..', '..', 'dashboard', 'out');
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' };

/** The sha256 source of every inline <script> (one without src), for the page's CSP. */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1])) continue;
    out.push(`'sha256-${crypto.createHash('sha256').update(m[2]).digest('base64')}'`);
  }
  return out;
}

const cspCache = new Map<string, { mtime: number; csp: string }>();

function cspFor(file: string, mtime: number, html: string): string {
  const hit = cspCache.get(file);
  if (hit && hit.mtime === mtime) return hit.csp;
  const scripts = ["'self'", ...new Set(inlineScriptHashes(html))].join(' ');
  const csp = `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`;
  cspCache.set(file, { mtime, csp });
  return csp;
}

const isFile = (p: string) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
const exists = (p: string) => fs.statSync(p, { throwIfNoEntry: false }) !== undefined;

/** Finds the file for a path under the app, or null. Each segment is the exact name when it exists, else `_`. */
export function resolveAppFile(urlPath: string, outDir: string): string | null {
  const raw = urlPath.split('/').filter(Boolean);
  const segs: string[] = [];
  for (const r of raw) {
    let s: string;
    try {
      s = decodeURIComponent(r);
    } catch {
      return null;
    }
    if (s === '.' || s === '..' || /[\\/\0]/.test(s) || /%2e/i.test(r) && s.startsWith('.')) return null;
    segs.push(s);
  }
  let dir = outDir;
  for (let i = 0; i < segs.length; i++) {
    const last = i === segs.length - 1;
    const exact = path.join(dir, segs[i]);
    const holder = path.join(dir, '_');
    if (last) {
      for (const c of [`${exact}.html`, path.join(exact, 'index.html'), exact]) if (isFile(c)) return inside(c, outDir);
      // A file name with an extension (Next's client-navigation payload `9.txt`) falls back to `_.txt`.
      const ext = path.extname(segs[i]);
      const fallbacks = ext ? [path.join(dir, `_${ext}`)] : [`${holder}.html`, path.join(holder, 'index.html')];
      for (const c of fallbacks) if (isFile(c)) return inside(c, outDir);
      return null;
    }
    if (exists(exact) && !isFile(exact)) dir = exact;
    else if (exists(holder)) dir = holder;
    else return null;
  }
  return isFile(path.join(dir, 'index.html')) ? inside(path.join(dir, 'index.html'), outDir) : null;
}

function inside(file: string, outDir: string): string | null {
  const rel = path.relative(path.resolve(outDir), path.resolve(file));
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? file : null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function serveApp(urlPath: string, res: http.ServerResponse, outDir: string): void {
  if (!isFile(path.join(outDir, 'index.html'))) {
    res.writeHead(503, { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`<!doctype html><meta charset="utf-8"><title>Dashboard not built</title><p>${esc('The new dashboard is not built yet. Run: npm run dashboard:build')}</p>`);
    return;
  }
  const file = resolveAppFile(urlPath, outDir);
  if (!file) {
    // A page path gets the app's own "Nothing here" page; a missing asset gets plain text.
    const page = path.join(outDir, '404.html');
    if (!urlPath.startsWith('/_next/') && isFile(page)) {
      const body = fs.readFileSync(page);
      res.writeHead(404, {
        ...BASE_HEADERS,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': cspFor(page, fs.statSync(page).mtimeMs, body.toString('utf8')),
      });
      res.end(res.req?.method === 'HEAD' ? undefined : body);
      return;
    }
    res.writeHead(404, { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(file).toLowerCase();
  const type = TYPES[ext] ?? 'application/octet-stream';
  const body = fs.readFileSync(file);
  const headers: Record<string, string> = { ...BASE_HEADERS, 'Content-Type': type };
  if (ext === '.html') {
    headers['Cache-Control'] = 'no-cache';
    headers['Content-Security-Policy'] = cspFor(file, fs.statSync(file).mtimeMs, body.toString('utf8'));
  } else if (urlPath.startsWith('/_next/static/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  else headers['Cache-Control'] = 'no-cache';
  res.writeHead(200, headers);
  res.end(res.req?.method === 'HEAD' ? undefined : body);
}

/** The dashboard app's source folder (dashboard/app), for the staleness check. */
export function appSrcDir(): string {
  return path.join(import.meta.dirname, '..', '..', 'dashboard', 'app');
}

function newestMtime(dir: string): number {
  let newest = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    newest = Math.max(newest, e.isDirectory() ? newestMtime(p) : fs.statSync(p).mtimeMs);
  }
  return newest;
}

/** For `factory doctor`: is the built dashboard there and newer than its source? A warning only. */
export function dashboardBundleCheck(outDir: string, srcDir: string): { ok: boolean; message: string } {
  const index = path.join(outDir, 'index.html');
  if (!isFile(index)) return { ok: false, message: 'dashboard not built: run npm run dashboard:build' };
  const src = exists(srcDir) ? newestMtime(srcDir) : 0;
  if (src > fs.statSync(index).mtimeMs) return { ok: false, message: 'dashboard build is older than its source: run npm run dashboard:build' };
  return { ok: true, message: 'dashboard built' };
}

/** A proof-of-work screenshot: only plain names the factory writes (no dots before .png, no slashes, no case games). */
export function serveProof(res: http.ServerResponse, home: string, taskId: number, file: string): void {
  let data: Buffer | null = null;
  if (/^[a-z0-9-]+\.png$/.test(file) && Number.isInteger(taskId) && taskId > 0) {
    try {
      data = fs.readFileSync(path.join(home, 'proof', String(taskId), file));
    } catch {
      data = null;
    }
  }
  if (!data) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
  res.end(data);
}
