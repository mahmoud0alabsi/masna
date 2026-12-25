// What the app itself remembers (not Masna's settings, which live in the Masna folder).
import fs from 'node:fs';
import path from 'node:path';

export interface AppSettings {
  /** The Masna folder the person chose; unset = ~/.masna. */
  home?: string;
  window?: { x?: number; y?: number; width: number; height: number };
  /** False once the person turned notifications off. */
  notify?: boolean;
  /** The new version the person was last told about, so each is announced once. */
  toldVersion?: string;
}

export function readSettings(file: string): AppSettings {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as AppSettings;
    const w = v.window;
    return {
      ...(typeof v.home === 'string' && path.isAbsolute(v.home) ? { home: v.home } : {}),
      ...(w && Number.isFinite(w.width) && Number.isFinite(w.height) ? { window: w } : {}),
      ...(typeof v.notify === 'boolean' ? { notify: v.notify } : {}),
      ...(typeof v.toldVersion === 'string' ? { toldVersion: v.toldVersion } : {}),
    };
  } catch {
    return {};
  }
}

export function writeSettings(file: string, s: AppSettings): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(s, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

/** The Masna folder in what the person picked: the folder itself, the .masna inside it, or a new .masna there. */
export function masnaFolderIn(picked: string, exists: (p: string) => boolean = fs.existsSync): { home: string; isNew: boolean } {
  const holds = (p: string) => exists(path.join(p, 'masna.yml')) || exists(path.join(p, 'ledger.db'));
  if (path.basename(picked) === '.masna' || holds(picked)) return { home: picked, isNew: !holds(picked) };
  const inside = path.join(picked, '.masna');
  return { home: inside, isNew: !holds(inside) };
}
