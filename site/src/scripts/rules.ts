// Change a value in the policy file and the pull requests move to where the gate would send them.
import { judge, type Policy, pullRequests, startingPolicy } from "../data/policy";
import { $, $$, reducedMotion } from "./dom";
import { policy, setPolicy } from "./line";

const selects = $$<HTMLSelectElement>("#policy-file select");
const reset = $("#policy-reset");
const lanes = { auto: $("#lane-auto"), you: $("#lane-you") };
const cards = pullRequests.map((pr) => ({ pr, card: $(`[data-pr="${pr.n}"]`) }));

const sort = () => {
  const before = cards.map(({ card }) => card.getBoundingClientRect());
  let waiting = 0;
  for (const { pr, card } of cards) {
    const verdict = judge(pr, policy);
    if (verdict.needsYou) waiting++;
    $("p", card).textContent = verdict.why;
    (verdict.needsYou ? lanes.you : lanes.auto).append(card);
  }
  const merging = cards.length - waiting;
  $("h3 span", lanes.you).textContent = String(waiting);
  $("h3 span", lanes.auto).textContent = String(merging);
  $("#gate-count b").textContent = `${waiting} wait for you`;
  $("#gate-count").lastChild!.textContent = `, ${merging} merge on their own`;
  reset.hidden = selects.every((select) => select.value === startingPolicy[select.dataset.key as keyof Policy]);

  if (reducedMotion) return;
  cards.forEach(({ card }, i) => {
    const after = card.getBoundingClientRect();
    const x = before[i].left - after.left;
    const y = before[i].top - after.top;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
    card.animate(
      [{ transform: `translate(${x}px, ${y}px)`, zIndex: 2 }, { transform: "none", zIndex: 2 }],
      { duration: 460, easing: "cubic-bezier(.3,.9,.3,1)" },
    );
  });
};

const fill = () => selects.forEach((select) => { select.value = policy[select.dataset.key as keyof Policy]; });
fill(); // a reload can bring back the last values
selects.forEach((select) => select.addEventListener("change", () => {
  setPolicy({ ...policy, [select.dataset.key as string]: select.value });
  sort();
}));
reset.addEventListener("click", () => {
  setPolicy({ ...startingPolicy });
  fill();
  sort();
  selects[0].focus({ preventScroll: true });
});
