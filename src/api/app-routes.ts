// Creating the factory's GitHub App from the dashboard (individual deployments).
//
// GET /github-app/new        page that hands GitHub the App's manifest (the person confirms on github.com)
// GET /github-app/callback   GitHub sends the person back with a one-time code; the factory saves the App
//
// Both are GETs because GitHub's flow is a browser round trip. Neither changes anything by itself:
// the App only exists once the person confirms it on GitHub, and the callback only accepts the
// one-time state this server handed out.

import crypto from 'node:crypto';
import type http from 'node:http';
import { appSettingsUrl, donePage, ManifestFlow, StateError, webUrl } from '../hosts/app-setup.ts';
import { yourLogin } from '../config.ts';
import { appConfigured } from '../hosts/identity.ts';
import { FactorySettings } from './factory-settings.ts';
import type { FactoryService } from '../service.ts';

/** GitHub's limits for an App's name, which is also its bot's name. GitHub says so if it is taken. */
export const APP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,33}$/;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><body style="font:16px system-ui;max-width:560px;margin:60px auto;padding:0 16px">${body}`;

/** The API URL the App is made on: the projects' own GitHub when they all share one, else github.com. */
export function appApiUrl(service: FactoryService): string {
  const urls = [...new Set(service.cfg.projects.map((p) => p.apiUrl.replace(/\/+$/, '')))];
  return urls.length === 1 ? urls[0] : 'https://api.github.com';
}

export function appRoutes(o: { service: FactoryService; flow?: ManifestFlow; secure?: boolean; onChange?: () => void }) {
  const { service } = o;
  const flow = o.flow ?? new ManifestFlow({ apiUrl: appApiUrl(service), home: service.cfg.home, publicUrl: process.env.FACTORY_PUBLIC_URL });

  /** Answers the request when it is one of these routes; false otherwise. */
  return async function handle(req: http.IncomingMessage, path: string, url: URL, send: (status: number, body: string, type?: string, extra?: Record<string, string>) => void): Promise<boolean> {
    if (path !== '/github-app/new' && path !== '/github-app/callback') return false;
    if (req.method !== 'GET') return send(405, 'GET only', 'text/plain'), true;
    if (service.cfg.deployment !== 'individual') {
      send(403, page('Not here', '<p>A team factory sets its GitHub App up with <code>factory github-app create</code> or its environment.</p>'));
      return true;
    }

    if (path === '/github-app/new') {
      if (appConfigured()) {
        send(200, page('Already set up', `<p>The factory already has a GitHub App. Install it on more accounts or repos from its page on GitHub.</p><p><a href="/">Back to the dashboard</a></p>`));
        return true;
      }
      const org = url.searchParams.get('org')?.trim() || undefined;
      if (org && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(org)) return send(400, page('Bad organisation', '<p>That is not a GitHub organisation name.</p>')), true;
      const name = url.searchParams.get('name')?.trim() || (await flow.suggestName(org ?? yourLogin(service.cfg)));
      if (!APP_NAME_RE.test(name)) return send(400, page('Bad name', '<p>A bot name is 2 to 34 letters, digits, spaces, dots, dashes or underscores.</p>')), true;
      const proto = o.secure ? 'https' : 'http';
      const html = flow.start({ name, org, redirectUrl: `${proto}://${req.headers.host}/github-app/callback` });
      // This one page may post a form to GitHub, and run its one-line auto-submit script.
      const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
      const hash = crypto.createHash('sha256').update(script).digest('base64');
      send(200, html, 'text/html; charset=utf-8', {
        'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; form-action ${webUrl(appApiUrl(service))}; frame-ancestors 'none'; base-uri 'none'`,
        'Referrer-Policy': 'no-referrer',
      });
      return true;
    }

    try {
      const { app, installUrl } = await flow.finish(url.searchParams.get('state'), url.searchParams.get('code'));
      // From now on every GitHub call reads the App from the environment, as at startup.
      new FactorySettings(service).connect(app);
      for (const p of service.cfg.projects) await service.ledger.recordEvent(p.id, 'github_app.created', { app: app.slug, appId: app.appId });
      o.onChange?.();
      send(200, donePage({ slug: app.slug!, installUrl, back: '/settings', settingsUrl: appSettingsUrl(appApiUrl(service), app), logoUrl: '/brand/bot-logo.png' }), 'text/html; charset=utf-8', { 'Referrer-Policy': 'no-referrer' });
    } catch (e) {
      if (e instanceof StateError) send(400, page('Start again', `<p>${esc(e.message)}</p><p><a href="/">Back to the dashboard</a></p>`));
      else send(502, page('Not created', `<p>Could not create the App: ${esc((e as Error).message)}</p><p><a href="/">Back to the dashboard</a></p>`));
    }
    return true;
  };
}
