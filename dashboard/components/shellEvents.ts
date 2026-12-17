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
