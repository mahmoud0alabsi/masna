// The workflow presets and the switch that lets low risk merge. The kill switch is in line.ts.
import { presets } from "../data/workflow";
import { $, $$, press } from "./dom";

const presetButtons = $$("#presets button");
const steps = $$("#preset-steps li");
presetButtons.forEach((button) => button.addEventListener("click", () => {
  press(presetButtons, button);
  presets[button.dataset.preset as string].forEach((run, i) => {
    steps[i].classList.toggle("on", Boolean(run));
    $("em", steps[i]).textContent = typeof run === "string" ? run : "";
  });
}));

const observe = $("#observe");
observe.addEventListener("click", () => {
  const on = observe.getAttribute("aria-checked") !== "true";
  observe.setAttribute("aria-checked", String(on));
  for (const result of $$("#observe-log [data-low]")) {
    result.textContent = on ? "Merged by your rules" : "Would have merged. You did it.";
    result.classList.toggle("ok", on);
  }
});
