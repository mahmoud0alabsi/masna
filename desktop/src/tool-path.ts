// A Mac app opened from Finder gets PATH=/usr/bin:/bin:/usr/sbin:/sbin, without the folders a
// terminal adds, so the engine would not find docker (or Homebrew's git). These are the places
// Docker Desktop, OrbStack, Colima, Rancher Desktop, Homebrew and MacPorts put their commands.
import path from 'node:path';

export function toolPath(current: string | undefined, homedir: string): string {
  const usual = [
    '/usr/local/bin',
    '/opt/homebrew/bin',
    path.join(homedir, '.docker', 'bin'),
    path.join(homedir, '.orbstack', 'bin'),
    path.join(homedir, '.rd', 'bin'),
    path.join(homedir, '.local', 'bin'),
    '/opt/local/bin',
    '/Applications/Docker.app/Contents/Resources/bin',
    '/snap/bin', // Ubuntu's own Docker package
  ];
  // What is already there comes first, so an app started from a terminal finds the same tools it does.
  const had = (current || '/usr/bin:/bin:/usr/sbin:/sbin').split(':').filter(Boolean);
  const system = had.every((p) => ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].includes(p));
  return [...new Set(system ? [...usual, ...had] : [...had, ...usual])].join(':');
}
