export const $ = <T extends HTMLElement = HTMLElement>(selector: string, within: ParentNode = document) =>
  within.querySelector(selector) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(selector: string, within: ParentNode = document) =>
  [...within.querySelectorAll<T>(selector)];

export const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const theme = () => document.documentElement.dataset.theme as "light" | "dark";

/** Presses one button of a group and releases the rest. */
export const press = (buttons: HTMLElement[], pressed: HTMLElement) =>
  buttons.forEach((button) => button.setAttribute("aria-pressed", String(button === pressed)));

/** Runs now, and again on every scroll and resize. */
export const onScroll = (run: () => void) => {
  addEventListener("scroll", run, { passive: true });
  addEventListener("resize", run);
  run();
};
