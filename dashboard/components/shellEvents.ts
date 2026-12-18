import { applyTheme, type ThemeChoice } from '../lib/theme';

/** Opens the ⌘K palette. */
export const PALETTE_EVENT = 'sf:palette';
export const openPalette = () => window.dispatchEvent(new Event(PALETTE_EVENT));
/** Tells the theme switch that something else (the palette) changed the theme. */
export const THEME_EVENT = 'sf:theme';
export const setTheme = (c: ThemeChoice) => {
  applyTheme(c);
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: c }));
};

/** A page tells the top bar the title of what it shows (a PR's or task's title), keyed by its path. */
export const CRUMB_EVENT = 'sf:crumb';
export type CrumbTitle = { key: string; title: string };
let lastCrumb: CrumbTitle | null = null;
export const crumbTitle = () => lastCrumb;
export const setCrumbTitle = (key: string, title: string) => {
  lastCrumb = { key, title };
  window.dispatchEvent(new CustomEvent(CRUMB_EVENT, { detail: lastCrumb }));
};
