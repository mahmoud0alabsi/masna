// The arithmetic of a canvas that can be moved and zoomed: where a drawing sits inside its frame
// (`x`, `y`: the drawing's top left corner in the frame, in pixels; `k`: its scale), how to fit
// it, how to zoom about a point so that point stays put, and how far it may be moved. Pure, so it
// is tested alone; the workflow graph is the one canvas that uses it.

export interface View {
  x: number;
  y: number;
  k: number;
}
export interface Size {
  w: number;
  h: number;
}
export interface Rect extends Size {
  x: number;
  y: number;
}
export interface Point {
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 2;
/** The room left around a drawing that is fitted to its frame, and around a step brought into view. */
export const FIT_PAD = 24;
/** How much of the drawing always stays inside the frame, so it cannot be lost by dragging. */
export const KEEP = 80;
/** The zoom levels the buttons and keys step through. */
export const ZOOM_STOPS = [0.4, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2];

/**
 * The frame's height, the same in every view and before the graph is read: it follows the window
 * and nothing else, so switching views or reading the data never moves what is under it.
 */
export const CANVAS_FRAME_H = 'h-[clamp(420px,calc(100vh-300px),760px)]';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function clampZoom(k: number): number {
  return clamp(k, MIN_ZOOM, MAX_ZOOM);
}

/** The smallest zoom a page opens a drawing at: under it the words in a step are too small to read. */
export const READ_ZOOM = 0.75;

/**
 * The whole drawing inside the frame with room around it, centred. Never larger than life (a small
 * drawing is not blown up) and never under `least`: a drawing too large even for that starts at
 * the frame's top left, where it begins. The Fit button shows all of it down to the smallest zoom;
 * a page that opens passes `READ_ZOOM`, so a wide drawing in a narrow window opens readable and
 * is moved, not shrunk until it cannot be read.
 */
export function fitView(content: Size, frame: Size, pad = FIT_PAD, least = MIN_ZOOM): View {
  const k = Math.max(clampZoom(least), clampZoom(Math.min(1, (frame.w - pad * 2) / content.w, (frame.h - pad * 2) / content.h)));
  const place = (room: number, size: number) => (size * k + pad * 2 > room ? pad : Math.round((room - size * k) / 2));
  return { x: place(frame.w, content.w), y: place(frame.h, content.h), k };
}

/** Zoom to `k` so that what is under `at` (a point of the frame) stays under it. */
export function zoomAbout(view: View, at: Point, k: number): View {
  const to = clampZoom(k);
  const f = to / view.k;
  return { x: Math.round(at.x - (at.x - view.x) * f), y: Math.round(at.y - (at.y - view.y) * f), k: to };
}

/** The next zoom level up (`dir` 1) or down (-1) from `k`. */
export function zoomStep(k: number, dir: 1 | -1): number {
  const eps = 0.005;
  if (dir > 0) return ZOOM_STOPS.find((s) => s > k + eps) ?? MAX_ZOOM;
  return [...ZOOM_STOPS].reverse().find((s) => s < k - eps) ?? MIN_ZOOM;
}

/**
 * The zoom after a wheel turn with Ctrl or Cmd held, which is also what a trackpad pinch sends.
 * A mouse wheel's notch is a large number and a pinch a stream of small ones, so one event never
 * counts for more than half a notch.
 */
export function wheelZoom(k: number, deltaY: number): number {
  return clampZoom(k * Math.exp(-clamp(deltaY, -50, 50) * 0.005));
}

/** The view kept where at least a corner of the drawing is still inside the frame. */
export function clampPan(view: View, content: Size, frame: Size, keep = KEEP): View {
  const axis = (at: number, size: number, room: number) => {
    const seen = Math.min(keep, size * view.k, room);
    return clamp(at, seen - size * view.k, room - seen);
  };
  const x = axis(view.x, content.w, frame.w);
  const y = axis(view.y, content.h, frame.h);
  return x === view.x && y === view.y ? view : { ...view, x, y };
}

/**
 * A plain wheel or a two-finger scroll over the canvas. The canvas acts like any box that scrolls:
 * it moves the drawing along an axis only while the drawing is larger than the frame there and
 * has not reached its end; otherwise the turn is left to the page (`used` false), so a drawing
 * that fits never traps the page's scroll.
 */
export function wheelPan(view: View, dx: number, dy: number, content: Size, frame: Size, pad = FIT_PAD): { view: View; used: boolean } {
  const axis = (at: number, d: number, size: number, room: number) => {
    const lo = room - pad - size * view.k;
    const hi = pad;
    // The drawing fits here, or was dragged past the end: the wheel only brings it back, never further.
    if (lo >= hi) return at;
    return clamp(at - d, Math.min(lo, at), Math.max(hi, at));
  };
  const x = Math.round(axis(view.x, dx, content.w, frame.w));
  const y = Math.round(axis(view.y, dy, content.h, frame.h));
  // The page takes the turn when the axis that was turned most did not move.
  const used = Math.abs(dy) >= Math.abs(dx) ? y !== view.y : x !== view.x;
  return used ? { view: { ...view, x, y }, used } : { view, used };
}

/** How far to move something at `rect` (in the frame) so it is inside the frame with room around it. */
export function nudge(rect: Rect, frame: Size, pad = FIT_PAD): Point {
  const axis = (at: number, size: number, room: number) => {
    // Larger than the room: show where it starts.
    if (size + pad * 2 > room) return pad - at;
    if (at < pad) return pad - at;
    if (at + size > room - pad) return room - pad - (at + size);
    return 0;
  };
  return { x: Math.round(axis(rect.x, rect.w, frame.w)), y: Math.round(axis(rect.y, rect.h, frame.h)) };
}

/** The view moved as little as it takes to show `rect` (a part of the drawing, in its own measures). */
export function reveal(view: View, rect: Rect, frame: Size, pad = FIT_PAD): View {
  const d = nudge({ x: view.x + rect.x * view.k, y: view.y + rect.y * view.k, w: rect.w * view.k, h: rect.h * view.k }, frame, pad);
  return d.x || d.y ? { ...view, x: view.x + d.x, y: view.y + d.y } : view;
}

/**
 * Two fingers: `from` is where the view and the fingers were when the second one came down
 * (`mid` between them, `gap` apart), `mid` and `gap` where they are now. The drawing grows with
 * the gap and what was between the fingers stays between them.
 */
export function pinchView(from: { view: View; mid: Point; gap: number }, mid: Point, gap: number): View {
  const k = clampZoom(from.view.k * (gap / Math.max(1, from.gap)));
  const f = k / from.view.k;
  return { x: Math.round(mid.x - (from.mid.x - from.view.x) * f), y: Math.round(mid.y - (from.mid.y - from.view.y) * f), k };
}

/** The dotted grid for a view: it moves and grows with the drawing, and thins out before the dots crowd. */
export function gridOf(view: View, base = 22): { size: number; x: number; y: number } {
  let size = base * view.k;
  while (size < base / 2) size *= 2;
  const wrap = (v: number) => ((v % size) + size) % size;
  return { size, x: wrap(view.x), y: wrap(view.y) };
}

export function sameView(a: View, b: View): boolean {
  return a.x === b.x && a.y === b.y && a.k === b.k;
}
