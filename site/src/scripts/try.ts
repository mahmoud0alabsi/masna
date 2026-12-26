// The dashboard on the page: a film that plays by itself, then the real thing once you click it.
import { $, reducedMotion, theme } from "./dom";

const app = $("#app");
const film = $<HTMLVideoElement>("#film");
const take = $("#take");
const pause = $("#film-pause");
const over = $("#try-over");
const note = $("#try-note");
const playing = note.innerHTML;
const phone = matchMedia("(max-width: 860px)");

let wanted = !reducedMotion;
let near = false;
let demo: HTMLIFrameElement | undefined;
let live = false;

const showFilm = () => {
  const name = `${app.dataset.film}/${phone.matches ? "phone" : "wide"}-${theme()}`;
  film.poster = `${name}.jpg`;
  if (near && !film.src.endsWith(`${name}.mp4`)) film.src = `${name}.mp4`;
  pause.textContent = wanted ? "Pause the film" : "Play the film";
  if (near && wanted && !live) film.play().catch(() => {});
  else film.pause();
};
new IntersectionObserver(([entry]) => {
  near = entry.isIntersecting;
  showFilm();
}, { rootMargin: "200px" }).observe(app);
phone.addEventListener("change", () => (live && phone.matches ? startOver() : showFilm()));
pause.addEventListener("click", () => {
  wanted = !wanted;
  showFilm();
});

// The dashboard keeps the size it has in the film, so taking over changes nothing you see.
const fit = () => {
  if (!demo) return;
  const width = app.clientWidth >= 1000 ? 1440 : 1180;
  demo.style.width = `${width}px`;
  demo.style.height = `${width * 0.625}px`;
  demo.style.transform = `scale(${app.clientWidth / width})`;
};
new ResizeObserver(fit).observe(app);

const load = () => {
  if (demo || phone.matches) return;
  demo = document.createElement("iframe");
  demo.title = "Masna's dashboard with an example project";
  demo.src = `${app.dataset.demo}/p/_/inbox.html?theme=${theme()}`;
  demo.inert = true;
  app.prepend(demo);
  fit();
};
const goLive = () => {
  if (!demo?.dataset.ready) return;
  live = true;
  demo.inert = false;
  app.classList.add("live");
  app.classList.remove("opening");
  note.innerHTML = "<b>It is yours.</b> Merge something, or send it back.";
  pause.hidden = true;
  over.hidden = false;
  film.pause();
  demo.focus();
};
function startOver() {
  demo?.remove();
  demo = undefined;
  live = false;
  app.classList.remove("live", "opening");
  note.innerHTML = playing;
  pause.hidden = false;
  over.hidden = true;
  film.currentTime = 0;
  showFilm();
}

addEventListener("message", (event) => {
  if (!demo || event.source !== demo.contentWindow || event.data?.demo !== "ready") return;
  demo.dataset.ready = "yes";
  if (app.classList.contains("opening")) goLive();
});
app.addEventListener("pointerenter", load);
take.addEventListener("focus", load);
take.addEventListener("click", () => {
  if (phone.matches) return pause.click();
  load();
  app.classList.add("opening");
  goLive();
});
over.addEventListener("click", startOver);
addEventListener("masna:theme", () => {
  demo?.contentWindow?.postMessage({ theme: theme() }, "*");
  showFilm();
});
