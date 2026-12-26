// The example task: which stop you are reading, and what you do with it at the end.
import { $, $$, onScroll } from "./dom";

const stops = $$("#stops > li");
const shown = $("#story-window");
const screens = $$(".screens > div", shown);
const rail = $$(".rail span", shown);
const who = (shown.dataset.who ?? "").split(" ");

let current = 0;
onScroll(() => {
  const distance = (stop: HTMLElement) => {
    const box = stop.getBoundingClientRect();
    return Math.abs(box.top + box.height / 2 - innerHeight / 2);
  };
  const nearest = stops.reduce((best, stop, i) => (distance(stop) < distance(stops[best]) ? i : best), 0);
  if (nearest === current) return;
  current = nearest;
  stops.forEach((stop, i) => stop.classList.toggle("on", i === current));
  screens.forEach((screen, i) => screen.classList.toggle("on", i === current));
  rail.forEach((name, i) => {
    name.classList.toggle("done", i < current);
    name.classList.toggle("current", i === current);
  });
  shown.className = `window ${who[current]}`;
});

// The last stop is drawn twice, beside the text and under it on phones. Both change together.
const endings = $$("[data-ending]");
document.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("[data-end]");
  if (!button) return;
  for (const ending of endings) {
    $$("[data-when]", ending).forEach((part) => { part.hidden = part.dataset.when !== button.dataset.end; });
  }
  $("[data-when]:not([hidden]) button", button.closest("[data-ending]")!).focus({ preventScroll: true });
});
