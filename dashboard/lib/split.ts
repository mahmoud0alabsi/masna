// How wide the side column of a two-column tab may be, in percent of the tab: neither column is
// dragged away.

export const SPLIT_STEP = 2;
export const clampShare = (v: number): number => Math.min(60, Math.max(20, v));
