// Where a link goes: Masna's own pages stay in the window, everything else opens in the person's browser.

export type LinkTarget = 'window' | 'browser' | 'nowhere';

export function linkTarget(to: string, origin: string): LinkTarget {
  let url: URL;
  try {
    url = new URL(to);
  } catch {
    return 'nowhere';
  }
  if (url.origin === origin) {
    // Creating the GitHub App is a round trip through github.com, where only the browser is signed in.
    return url.pathname.startsWith('/github-app/') ? 'browser' : 'window';
  }
  return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:' ? 'browser' : 'nowhere';
}
