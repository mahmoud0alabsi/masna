// A Mac app opened from Finder gets PATH=/usr/bin:/bin:/usr/sbin:/sbin, without the folders a
// terminal adds, so the engine would not find docker (or Homebrew's git). These are the places
// Docker Desktop, OrbStack, Colima, Rancher Desktop, Homebrew and MacPorts put their commands. On
// Windows a program keeps the PATH from before Docker or Git was installed until the next sign-in.
import path from 'node:path';

export function toolPath(env: NodeJS.ProcessEnv, homedir: string, platform: string = process.platform): string {
  if (platform === 'win32') {
    const { join } = path.win32;
    const programs = env.ProgramFiles ?? 'C:\\Program Files';
    const local = env.LOCALAPPDATA ?? join(homedir, 'AppData', 'Local');
    const had = (env.PATH ?? '').split(';').filter(Boolean);
    return [
      ...new Set([
        ...had,
        join(programs, 'Docker', 'Docker', 'resources', 'bin'),
        join(programs, 'Git', 'cmd'),
        join(local, 'Programs', 'Git', 'cmd'),
        join(programs, 'Rancher Desktop', 'resources', 'resources', 'win32', 'bin'),
      ]),
    ].join(';');
  }
  const usual = [
    '/usr/local/bin',
    '/opt/homebrew/bin',
    path.posix.join(homedir, '.docker', 'bin'),
    path.posix.join(homedir, '.orbstack', 'bin'),
    path.posix.join(homedir, '.rd', 'bin'),
    path.posix.join(homedir, '.local', 'bin'),
    '/opt/local/bin',
    '/Applications/Docker.app/Contents/Resources/bin',
    '/snap/bin', // Ubuntu's own Docker package
  ];
  // What is already there comes first, so an app started from a terminal finds the same tools it does.
  const had = (env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin').split(':').filter(Boolean);
  const system = had.every((p) => ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].includes(p));
  return [...new Set(system ? [...usual, ...had] : [...had, ...usual])].join(':');
}

/** The environment the engine gets: the app's own, with that PATH under one name (Windows calls it Path). */
export function engineEnv(env: NodeJS.ProcessEnv, homedir: string, platform: string = process.platform): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && k.toUpperCase() !== 'PATH') out[k] = v;
  out.PATH = toolPath(env, homedir, platform);
  return out;
}
