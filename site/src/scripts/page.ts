// The survey text that lights up as you read, and the comparison on phones. The header is header.ts.
import { $, $$, onScroll, press, reducedMotion } from "./dom";
import "./header";

const text = $("#why-text");
const words = $$("span", text);
onScroll(() => {
  const box = text.getBoundingClientRect();
  const read = reducedMotion ? 1 : (innerHeight * 0.86 - box.top) / (box.height + innerHeight * 0.32);
  words.forEach((word, i) => word.classList.toggle("on", i < Math.round(read * words.length)));
});

const compareButtons = $$("#compare-with button");
compareButtons.forEach((button, i) => button.addEventListener("click", () => {
  $("#compare-table").dataset.with = String(i);
  press(compareButtons, button);
}));
