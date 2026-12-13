// How tall the orchestration canvas is, and where its view starts. Pure, so it can be tested
// without a browser; the canvas component wires it to the drag handle and localStorage.

import { LAYOUT } from './layout.ts';

export const CANVAS_HEIGHT_KEY = 'factory.canvasHeight';
export const CANVAS_MIN_HEIGHT = 260;
const AUTO_MAX = 640;
/** Room left for the header, tabs and strip when the canvas is dragged to fill the window. */
const WINDOW_MARGIN = 140;

/** Tall enough for the tallest column (at about the zoom a 4-column fit gives), never a sea of dots. */
export function autoHeight(rows: number): number {
  return Math.min(AUTO_MAX, Math.max(CANVAS_MIN_HEIGHT, rows * (LAYOUT.rowHeight + LAYOUT.rowGap) * 0.75 + 90));
}

/** A dragged height: at least the minimum, at most the window less its chrome. */
export function clampHeight(h: number, windowHeight: number): number {
  return Math.round(Math.min(Math.max(CANVAS_MIN_HEIGHT, h), Math.max(CANVAS_MIN_HEIGHT, windowHeight - WINDOW_MARGIN)));
}

/** The height remembered in this browser, or null when there is none (or it is not a sane number). */
export function storedHeight(raw: string | null, windowHeight: number): number | null {
  const n = Number(raw);
  if (!raw || !Number.isFinite(n) || n <= 0) return null;
  return clampHeight(n, windowHeight);
}

/** Where a view too wide to fit should start: the first column that has work in it. */
export function startColumnX(boxXs: number[]): number {
  return boxXs.length ? Math.min(...boxXs) : 0;
}
