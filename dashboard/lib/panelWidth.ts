// The right-hand panel's width and whether it is collapsed, remembered per browser.

export const PANEL_MIN = 320;
export const PANEL_MAX = 760;

/** A width that fits: at least PANEL_MIN, at most PANEL_MAX and at most 60% of the window. */
export function clampWidth(w: number, viewport: number): number {
  const max = Math.max(PANEL_MIN, Math.min(PANEL_MAX, Math.floor(viewport * 0.6)));
  return Math.round(Math.min(max, Math.max(PANEL_MIN, w)));
}

export type PanelState = { width: number; collapsed: boolean };

/** Reads what was saved, falling back to the default for anything missing or broken. */
export function readPanel(raw: string | null, fallbackWidth: number): PanelState {
  const fallback = { width: fallbackWidth, collapsed: false };
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw) as Partial<PanelState>;
    return {
      width: typeof v.width === 'number' && Number.isFinite(v.width) ? v.width : fallbackWidth,
      collapsed: v.collapsed === true,
    };
  } catch {
    return fallback;
  }
}
