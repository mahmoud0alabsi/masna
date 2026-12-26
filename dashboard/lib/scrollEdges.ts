// A row that scrolls sideways inside its own box (a task's pipeline, its tabs): which edges hide
// more, so each can show a hint, and where to scroll so a part of it is in view.

export interface Edges {
  left: boolean;
  right: boolean;
}

/** Whether there is more to the left or the right of what shows. A pixel of slack, for rounding. */
export function scrollEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): Edges {
  return { left: scrollLeft > 1, right: scrollLeft + clientWidth < scrollWidth - 1 };
}

/**
 * The scroll position that shows a part lying from `start` to `end` in the row, with `margin`
 * beside it (room for the hint at the edge). The position is left alone when the part already
 * shows; a part wider than the box is shown from its start.
 */
export function scrollToShow(scrollLeft: number, clientWidth: number, scrollWidth: number, start: number, end: number, margin = 0): number {
  const max = Math.max(0, scrollWidth - clientWidth);
  let to = scrollLeft;
  if (end + margin > to + clientWidth) to = end + margin - clientWidth;
  if (start - margin < to) to = start - margin;
  return Math.min(max, Math.max(0, to));
}
