// "A new Masna is out". macOS only lets a signed app replace itself, on Linux the package manager does
// it and on Windows the installer, so this one says so and opens the download. Asks GitHub once a day for the newest release.

const REPO = 'mahmoud0alabsi/masna';
export const DMG = 'Masna-mac-arm64.dmg';
export const debFor = (arch: string): string => `Masna-linux-${arch}.deb`;
export const EXE = 'Masna-windows-x64.exe';
/** This computer's file in a release. */
export const downloadFor = (platform: string, arch: string): string => (platform === 'win32' ? EXE : platform === 'linux' ? debFor(arch) : DMG);

export interface Release {
  version: string;
  /** The file itself. */
  download: string;
  /** Its page, with what changed. */
  page: string;
}

const numbers = (v: string): number[] | null => {
  const m = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(v);
  return m && m.slice(1).map(Number);
};

export function isNewer(version: string, than: string): boolean {
  const [a, b] = [numbers(version), numbers(than)];
  if (!a || !b) return false;
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
}

/** The newest release that has `file`, or null when that one has not. Throws when GitHub does not answer. */
export async function newestRelease(fetchFn: (url: string, init?: RequestInit) => Promise<Response>, file: string): Promise<Release | null> {
  const r = await fetchFn(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
  const v = (await r.json()) as { tag_name?: unknown; assets?: { name?: unknown }[] };
  if (typeof v.tag_name !== 'string' || !numbers(v.tag_name) || !v.assets?.some((a) => a.name === file)) return null;
  // Addresses made here, not taken from the answer: only ever this repo's own.
  return {
    version: v.tag_name.replace(/^v/, ''),
    download: `https://github.com/${REPO}/releases/download/${v.tag_name}/${file}`,
    page: `https://github.com/${REPO}/releases/tag/${v.tag_name}`,
  };
}
