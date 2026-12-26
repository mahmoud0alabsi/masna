// Runs the 3D line behind the headline, and owns the state other sections share with it: the policy
// being tried in the file below, and the kill switch.
import { judge, type Policy, type PullRequest, pullRequests, startingPolicy, type Verdict } from "../data/policy";
import type { Line } from "./line-scene";
import { $, reducedMotion, theme } from "./dom";

export let policy: Policy = { ...startingPolicy };
export const setPolicy = (next: Policy) => { policy = next; };

const pause = $("#pause");
let line: Line | undefined;
let running = !reducedMotion;
let killed = false;

const caption = (pr: PullRequest, verdict: Verdict) => {
  const [title, why, result] = $("#now").children as unknown as HTMLElement[];
  title.textContent = pr.title;
  why.textContent = verdict.why;
  result.textContent = verdict.needsYou ? "Waits for you" : "Merges once CI is green";
  result.className = `result ${verdict.needsYou ? "you" : "ok"}`;
};

const update = () => {
  line?.play(running && !killed);
  pause.textContent = killed ? "Start the line again" : running ? "Pause the line" : "Run the line";
};

export const kill = (on: boolean) => {
  killed = on;
  if (!on) running = true;
  $("#kill").setAttribute("aria-checked", String(on));
  $("#kill-command").textContent = `masna kill ${on ? "on" : "off"}`;
  $("#kill-note").textContent = on
    ? "Every agent has stopped, and nothing merges until you switch it back."
    : "Try it. It stops the line at the top of this page too.";
  update();
};
$("#kill").addEventListener("click", () => kill(!killed));
pause.addEventListener("click", () => {
  if (killed) return kill(false);
  running = !running;
  update();
});
update();

const tags = $("#tags");
// The scene is by far the largest file here, so the page shows first and the line follows.
import("./line-scene").then(({ startLine }) => {
  line = startLine({
    canvas: $<HTMLCanvasElement>("#line"),
    theme: theme(),
    pullRequests,
    judge: (pr) => judge(pr, policy),
    onGate: caption,
    onPlace: (places, width) => {
      if (!tags.children.length) {
        tags.append(...places.map((place) => Object.assign(document.createElement("span"), { className: place.who, textContent: place.name })));
      }
      places.forEach((place, i) => {
        const tag = tags.children[i] as HTMLElement;
        tag.style.transform = `translate(${place.x.toFixed(1)}px, ${place.y.toFixed(1)}px) translate(-50%, 0)`;
        tag.style.opacity = place.x < 34 || place.x > width - 24 ? "0" : "1";
      });
    },
  });
  line.onHover = (pr) => caption(pr, judge(pr, policy));
  addEventListener("masna:theme", () => line?.theme(theme()));
  $("#scene").classList.add("ready");
  update();
}).catch(() => {
  // No WebGL, or the file didn't load: the caption stays and still says what the gate does.
  $("#scene").remove();
  pause.remove();
});
