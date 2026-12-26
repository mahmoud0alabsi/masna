// The install tabs, the copy buttons, and a first button that fits the visitor's computer.
import { downloads } from "../data/links";
import { $, $$ } from "./dom";

const agent = navigator.userAgent;
// An iPad says it is a Mac, but a Mac has no touch screen.
const onPhone = /Android|iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
const system = onPhone ? "mac" : /Windows/.test(agent) ? "windows" : /Linux/.test(agent) ? "linux" : "mac";

const tabs = $$("[data-tab]");
const show = (name: string) => tabs.forEach((tab) => {
  const on = tab.dataset.tab === name;
  tab.setAttribute("aria-selected", String(on));
  tab.tabIndex = on ? 0 : -1;
  $(`#way-${tab.dataset.tab}`).hidden = !on;
});
tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => show(tab.dataset.tab as string));
  tab.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    show(next.dataset.tab as string);
    next.focus();
  });
});
show(system);

const download = $<HTMLAnchorElement>("#download");
if (onPhone) {
  // Masna can't run on a phone, so the button leads to how to install it on a computer.
  download.href = "#start";
  $("svg", download).remove();
  $("span", download).textContent = "How to install";
  $("#phone-note").hidden = false;
} else {
  download.href = downloads[system];
  $("span", download).textContent = `Download for ${{ mac: "Mac", linux: "Linux", windows: "Windows" }[system]}`;
}

$$(".copy").forEach((button) => button.addEventListener("click", async () => {
  const shown = $("pre", button.parentElement!).innerText;
  const commands = shown.replace(/^#.*\n/gm, "").replace(/^\$ /gm, "").replace(/\s+#.*$/gm, "");
  try {
    await navigator.clipboard.writeText(commands);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Select and copy";
  }
  setTimeout(() => { button.textContent = "Copy"; }, 1800);
}));
