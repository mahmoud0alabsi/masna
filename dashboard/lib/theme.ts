// Dark / Light / System, remembered in localStorage and applied before first paint.

export const THEME_KEY = 'sf-theme';
export type ThemeChoice = 'dark' | 'light' | 'system';

export function resolveTheme(stored: string | null, prefersDark: boolean): 'dark' | 'light' {
  if (stored === 'dark' || stored === 'light') return stored;
  return prefersDark ? 'dark' : 'light';
}

export function storedChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'dark' || v === 'light' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** Runs inline in <head> (its sha256 is in the engine's CSP). Keep it self-contained. */
export const themeBootstrap = `(function(){var s=null;try{s=localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}var d=false;try{d=matchMedia('(prefers-color-scheme: dark)').matches}catch(e){}document.documentElement.dataset.theme=s==='dark'||s==='light'?s:d?'dark':'light'})()`;

let stopWatching: (() => void) | null = null;

export function applyTheme(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // private mode: the choice lasts for this page only
  }
  stopWatching?.();
  stopWatching = null;
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const set = () => {
    document.documentElement.dataset.theme = resolveTheme(choice === 'system' ? null : choice, mq.matches);
  };
  set();
  if (choice === 'system') {
    mq.addEventListener('change', set);
    stopWatching = () => mq.removeEventListener('change', set);
  }
}
