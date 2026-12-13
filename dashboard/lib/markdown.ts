// Safety settings for rendering a plan written by an agent: no raw HTML, and only links that cannot run
// code. Kept apart from the component so tests can render with exactly these settings.

import type { Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Keeps http(s), mailto, in-page and same-site links; anything else becomes an empty link. */
export function safeUrl(url: string): string {
  const u = url.trim();
  if (u.startsWith('#') || (u.startsWith('/') && !u.startsWith('//'))) return u;
  return /^(https?:|mailto:)/i.test(u) ? u : '';
}

export const markdownOptions: Options = { remarkPlugins: [remarkGfm], skipHtml: true, urlTransform: safeUrl };
