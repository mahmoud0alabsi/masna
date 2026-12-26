// The header, the theme, the survey text that lights up as you read, and the comparison on phones.
import { $, $$, onScroll, press, reducedMotion, theme } from "./dom";

const header = $("#header");
onScroll(() => header.classList.toggle("scrolled", scrollY > 24));

const themeButton = $("#theme");
const nameTheme = () => themeButton.setAttribute("aria-label", `Switch to ${theme() === "dark" ? "light" : "dark"} theme`);
nameTheme();
themeButton.addEventListener("click", () => {
  const next = theme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("masna-theme", next); } catch {}
  nameTheme();
  dispatchEvent(new Event("masna:theme"));
});

const menuButton = $("#menu-btn");
const openMenu = (open: boolean) => {
  header.classList.toggle("open", open);
  menuButton.setAttribute("aria-expanded", String(open));
  menuButton.setAttribute("aria-label", open ? "Close the menu" : "Open the menu");
};
menuButton.addEventListener("click", () => openMenu(!header.classList.contains("open")));
document.addEventListener("click", (event) => {
  const target = event.target as Element;
  if (!header.contains(target) || target.closest("#menu a")) openMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !header.classList.contains("open")) return;
  openMenu(false);
  menuButton.focus();
});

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
