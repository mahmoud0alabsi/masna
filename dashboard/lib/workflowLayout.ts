// Where everything in the Workflow graph goes: the steps, the lines between them and the loops
// back. Three views share the same rows: Short (the main line and the two fix loops), Detailed
// (every step, the checks in one box) and All steps (each check on its own, inside its loop).
// Pure, so what each view draws is unit-tested.

import type { PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';

export type WorkflowViewMode = 'short' | 'detailed' | 'all';
export const VIEW_MODES: { id: WorkflowViewMode; name: string }[] = [
  { id: 'short', name: 'Short' },
  { id: 'detailed', name: 'Detailed' },
  { id: 'all', name: 'All steps' },
];

/** The fix loops' limits, from the workflow being shown. */
export interface LoopLimits {
  fixRounds: number;
  ciFixRounds: number;
}

export interface LayoutRow {
  id: PipelineStageId;
  title: string;
}
export interface LayoutNode {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  /** The pipeline stages this box stands for; clicking it opens one of them. Empty for your own PRs. */
  ids: PipelineStageId[];
  /** A titled box listing several steps, each its own button. */
  rows?: LayoutRow[];
  /** A step that only happens sometimes, or the start of your own PRs. */
  dashed?: boolean;
  bad?: boolean;
  /** How many went through in the last days is shown (not in Short, and not on stand-in boxes). */
  count?: boolean;
}
export type EdgeTone = 'flow' | 'loop' | 'plan' | 'bad';
export interface LayoutLabel {
  x: number;
  y: number;
  text: string;
  anchor: 'start' | 'middle' | 'end';
  tone: EdgeTone | 'good' | 'note';
}
export interface LayoutEdge {
  key: string;
  points: [number, number][];
  tone: EdgeTone;
  /** A plain step-to-next-step line: dots at its ends, no arrow head. */
  joined?: boolean;
}
export interface Layout {
  width: number;
  height: number;
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  labels: LayoutLabel[];
  frame: { x: number; y: number; w: number; h: number; title: string } | null;
}

export const NODE_H = 40;
const GAP = 28;
const PAD = 16;
export const GROUP = { head: 32, row: 30, foot: 6 };
const groupHeight = (rows: number) => GROUP.head + rows * GROUP.row + GROUP.foot;

export const CHECK_IDS: PipelineStageId[] = ['tests', 'local-ci', 'visual', 'review', 'specialists', 'challenge'];
const PR_FIX_IDS: PipelineStageId[] = ['pr-fixes', 'conflicts', 'ci-fixes'];
const TITLES: Partial<Record<PipelineStageId, string>> = {
  'pr-fixes': 'Fix comments', pr: 'Pull request', watch: 'Watch main', tests: 'Tests', challenge: 'Challenge', review: 'Review', specialists: 'Specialists',
};

/** `room` is the canvas's width: Short and Detailed stay on one row when it fits, else take two. */
export function layoutWorkflow(view: PipelineView, mode: WorkflowViewMode, limits: LoopLimits, room: number): Layout {
  const short = mode === 'short';
  const stages = new Map<PipelineStageId, PipelineStage>(view.stages.filter((s) => s.on).map((s) => [s.id, s]));
  const has = (id: PipelineStageId) => stages.has(id);
  const title = (id: PipelineStageId) => TITLES[id] ?? stages.get(id)!.title;

  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];
  const labels: LayoutLabel[] = [];
  let frame: Layout['frame'] = null;

  const add = (n: Omit<LayoutNode, 'h'> & { h?: number }): LayoutNode => {
    const node = { h: NODE_H, ...n };
    nodes.push(node);
    return node;
  };
  const step = (id: PipelineStageId, x: number, y: number, w: number) => add({ key: id, x, y, w, title: short && id === 'watch' ? 'Watch' : title(id), ids: [id], count: !short });
  const edge = (key: string, tone: EdgeTone, points: [number, number][], joined = false) => edges.push({ key, tone, points, joined });
  const label = (x: number, y: number, text: string, tone: LayoutLabel['tone'], anchor: LayoutLabel['anchor'] = 'middle') => labels.push({ x, y, text, tone, anchor });
  const join = (a: LayoutNode, b: LayoutNode) => edge(`${a.key}-${b.key}`, 'flow', [[a.x + a.w, a.y + NODE_H / 2], [b.x, b.y + NODE_H / 2]], true);
  const bottom = () => Math.max(0, ...nodes.map((n) => n.y + n.h), ...labels.map((l) => l.y + 10), frame ? frame.y + frame.h : 0);

  const checks = CHECK_IDS.filter(has);
  const prFixes = PR_FIX_IDS.filter(has);
  const tasks = has('build');
  const fails = `fails · max ${limits.fixRounds}`;

  // ---- What the two main rows hold, and how wide they are ------------------
  type Item = { key: string; w: number };
  const first: Item[] = tasks
    ? [
        ...(!short && has('request') ? [{ key: 'request', w: 138 }] : []),
        ...(has('plan') ? [{ key: 'plan', w: short ? 108 : 128 }] : []),
        ...(has('approve') ? [{ key: 'approve', w: short ? 128 : 150 }] : []),
        ...(has('write-tests') ? [{ key: 'write-tests', w: short ? 140 : 156 }] : []),
        { key: 'build', w: short ? 108 : 128 },
        ...(mode !== 'all' && checks.length ? [{ key: 'checks', w: short ? 128 : 190 }] : []),
      ]
    : [];
  const own = has('own-pr-review');
  const second: Item[] = [
    // With no task path your own PRs are where the line starts.
    ...(!tasks ? [{ key: 'byhand', w: 116 }, ...(own ? [{ key: 'own-pr-review', w: 184 }] : [])] : []),
    ...(tasks && has('pr') ? [{ key: 'pr', w: short ? 156 : 170 }] : []),
    { key: 'gate', w: short ? 112 : 122 },
    ...(has('merge') ? [{ key: 'merge', w: short ? 112 : 130 }] : []),
    ...(has('watch') ? [{ key: 'watch', w: short ? 112 : 164 }] : []),
  ];
  // Room for "Your review" between the gate and the merge.
  const yourReview = stages.get('merge')?.actor === 'factory';
  const gapAfter = (key: string) => (key === 'gate' && yourReview ? 90 : key === 'pr' ? (short ? 96 : 56) : GAP);
  const rowWidth = (row: Item[]) => row.reduce((s, i, n) => s + i.w + (n < row.length - 1 ? gapAfter(i.key) : 0), 0);
  const SEAM = 72;
  const oneRow = mode !== 'all' && first.length > 0 && rowWidth(first) + SEAM + rowWidth(second) + PAD * 2 <= room / 0.9;

  // ---- Row one: from the request to the checks ------------------------------
  const top = PAD + (has('plan') && has('approve') ? 40 : 0);
  const placed = new Map<string, LayoutNode>();
  let x = PAD + (second.some((i) => i.key === 'pr') && !oneRow ? 36 : 0);
  let prev: LayoutNode | null = null;
  for (const item of first) {
    let n: LayoutNode;
    if (item.key === 'checks') {
      n = short
        ? add({ key: 'checks', x, y: top, w: item.w, title: 'Checks', ids: checks })
        : add({ key: 'checks', x, y: top, w: item.w, h: groupHeight(checks.length), title: 'Checks', ids: checks, rows: checks.map((id) => ({ id, title: title(id) })), count: true });
    } else n = step(item.key as PipelineStageId, x, top, item.w);
    if (prev) join(prev, n);
    placed.set(item.key, n);
    prev = n;
    x += item.w + GAP;
  }

  const plan = placed.get('plan');
  const approve = placed.get('approve');
  if (plan && approve) {
    const y = plan.y - 34;
    edge('replan', 'plan', [[approve.x + approve.w / 2, approve.y], [approve.x + approve.w / 2, y], [plan.x + plan.w / 2, y], [plan.x + plan.w / 2, plan.y]]);
    label((plan.x + plan.w / 2 + approve.x + approve.w / 2) / 2, y, 'change plan', 'plan');
  }

  /** A down arrow and an up arrow between a step and the one that fixes what it finds. */
  const pair = (from: LayoutNode, to: LayoutNode, down: string, up: string) => {
    const c = from.x + from.w / 2;
    edge(`${from.key}-${to.key}`, 'loop', [[c + 30, from.y + from.h], [c + 30, to.y]]);
    edge(`${to.key}-${from.key}`, 'loop', [[c - 30, to.y], [c - 30, from.y + from.h]]);
    const mid = (from.y + from.h + to.y) / 2;
    label(c + 38, mid, down, 'loop', 'start');
    label(c - 38, mid, up, 'loop', 'end');
  };

  const box = placed.get('checks');
  if (box && has('fix')) {
    const fix = step('fix', box.x + box.w / 2 - 60, box.y + box.h + 50, 120);
    pair(box, fix, fails, 'again');
  }

  // All steps: the checks on a row of their own, with their loop around them.
  let lastCheck: LayoutNode | null = null;
  if (mode === 'all' && tasks && checks.length) {
    const frameY = bottom() + 40;
    const y = frameY + 56;
    // With one or two checks there is no room for words along the loop, so they go beside its
    // upright lines: the row starts further in and two checks stand further apart.
    const narrow = checks.length < 3;
    const between = narrow ? 160 : GAP;
    let cx = PAD + (narrow ? 150 : 36);
    const row: LayoutNode[] = checks.map((id) => {
      const n = step(id, cx, y, id === 'visual' ? 164 : 146);
      cx += n.w + between;
      return n;
    });
    row.forEach((n, i) => i && join(row[i - 1], n));
    lastCheck = row[row.length - 1];
    const firstCheck = row[0];
    const build = placed.get('build')!;
    const by = build.y + NODE_H / 2;
    const seam = frameY - 20;
    edge('build-checks', 'flow', [[build.x + build.w, by], [build.x + build.w + 24, by], [build.x + build.w + 24, seam], [PAD + 14, seam], [PAD + 14, y + NODE_H / 2], [firstCheck.x, y + NODE_H / 2]]);
    let height = y + NODE_H + 20 - frameY;
    let right = lastCheck.x + lastCheck.w + 8;
    if (has('fix')) {
      const fy = y + NODE_H + (row.length === 1 ? 50 : 70);
      const mid = (firstCheck.x + lastCheck.x + lastCheck.w) / 2;
      const fix = step('fix', mid - 60, fy, 120);
      if (row.length === 1) pair(lastCheck, fix, 'something failed or blocks', 'run the checks again');
      else {
        const lastX = lastCheck.x + lastCheck.w / 2;
        const firstX = firstCheck.x + firstCheck.w / 2;
        const fixY = fy + NODE_H / 2;
        const words = y + NODE_H + 44;
        edge('checks-fix', 'loop', [[lastX, y + NODE_H], [lastX, fixY], [fix.x + fix.w, fixY]]);
        edge('fix-checks', 'loop', [[fix.x, fixY], [firstX, fixY], [firstX, y + NODE_H]]);
        if (narrow) {
          label(lastX + 8, words, 'something failed or blocks', 'loop', 'start');
          label(firstX - 8, words, 'run the checks again', 'loop', 'end');
        } else {
          label((lastX + fix.x + fix.w) / 2, fixY, 'something failed or blocks', 'loop');
          label((firstX + fix.x) / 2, fixY, 'run the checks again', 'loop');
        }
        // A failing local CI goes straight back: the checks after it wait for the next round.
        const ci = row.find((n) => n.key === 'local-ci');
        if (ci && ci !== lastCheck) {
          // As the first check it already has the line coming back up, so this one leaves beside it.
          const ciX = ci.x + ci.w / 2 + (ci === firstCheck ? 24 : 0);
          const elbow = y + NODE_H + (narrow ? 22 : 34);
          edge('ci-fix', 'loop', [[ciX, y + NODE_H], [ciX, elbow], [mid, elbow], [mid, fy]]);
          label((ciX + mid) / 2, elbow, 'CI fails: skips the rest', 'loop');
        }
      }
      const out = fy + NODE_H + 24;
      edge('fix-you', 'bad', [[fix.x + fix.w / 2, fy + NODE_H], [fix.x + fix.w / 2, out], [fix.x + fix.w / 2 + 110, out]]);
      label(fix.x + fix.w / 2 + 118, out, 'still failing: draft PR, your turn', 'bad', 'start');
      height = out + 18 - frameY;
      right = Math.max(right, fix.x + fix.w / 2 + 320, narrow ? lastCheck.x + lastCheck.w / 2 + 180 : 0);
    }
    const rounds = has('fix') ? `Check and fix · up to ${limits.fixRounds} round${limits.fixRounds === 1 ? '' : 's'}` : 'Checks';
    frame = { x: PAD, y: frameY, w: Math.max(right + 16, 420) - PAD, h: height, title: rounds };
  }

  // ---- Row two: every pull request -----------------------------------------
  let y2 = top;
  let x2 = x - GAP + SEAM;
  if (!oneRow) {
    y2 = first.length ? bottom() + 62 : PAD;
    x2 = PAD + (tasks ? 36 : 0);
  }
  prev = null;
  for (const item of second) {
    const n =
      item.key === 'byhand'
        ? add({ key: 'byhand', x: x2, y: y2, w: item.w, title: view.prs === 'all' ? 'Every PR' : 'Your PRs', ids: [], dashed: true })
        : step(item.key as PipelineStageId, x2, y2, item.w);
    if (prev) join(prev, n);
    placed.set(item.key, n);
    prev = n;
    x2 += item.w + gapAfter(item.key);
  }
  const gate = placed.get('gate')!;
  const pr = placed.get('pr');

  // From the last check (or the box, or the build) on to the pull request, or the gate without one.
  const from = lastCheck ?? placed.get('checks') ?? placed.get('build');
  if (from) {
    const to = pr ?? gate;
    const fy = from.y + NODE_H / 2;
    if (oneRow) join(from, to);
    else {
      const turn = Math.max(from.x + from.w + 24, frame ? frame.x + frame.w - 14 : 0);
      const seam = y2 - (frame ? 28 : 30);
      const tx = to.x + to.w / 2;
      edge('to-pr', 'flow', [[from.x + from.w, fy], [turn, fy], [turn, seam], [tx, seam], [tx, to.y]]);
      if (checks.length) label(Math.max(tx + 60, turn - 90), seam, 'all pass', 'good');
    }
  }

  const under = y2 + NODE_H + 50;
  // What happens to an open pull request.
  const prAnchor = pr ?? placed.get('own-pr-review');
  if (prAnchor && prFixes.length) {
    let fixer: LayoutNode;
    if (short) fixer = add({ key: 'prfix', x: prAnchor.x + prAnchor.w / 2 - 66, y: under, w: 132, title: 'Fix the PR', ids: prFixes });
    else {
      const w = Math.max(190, prAnchor.w);
      fixer = add({ key: 'prfix', x: Math.max(PAD, prAnchor.x + prAnchor.w / 2 - w / 2), y: under, w, h: groupHeight(prFixes.length), title: 'While the PR is open', ids: prFixes, rows: prFixes.map((id) => ({ id, title: title(id) })), count: true });
    }
    const rechecks = has('pr-fixes') || has('conflicts');
    pair(prAnchor, fixer, short ? 'comment, conflict, red CI' : 'when needed', 'push');
    if (!short && rechecks) label(fixer.x + 4, fixer.y + fixer.h + 14, 'Comment and conflict fixes are checked again first', 'note', 'start');
  }

  // Your own pull requests come into the gate from below.
  if (tasks) {
    // Left of the gate's middle, clear of the line to Your review.
    const cx = gate.x + gate.w / 2 - 30;
    let above: LayoutNode = gate;
    let y = under;
    if (own) {
      const review = step('own-pr-review', cx - 73, y, 146);
      edge('own-gate', 'flow', [[cx, review.y], [cx, gate.y + NODE_H]]);
      above = review;
      y += NODE_H + 30;
    }
    const source = add({ key: 'byhand', x: cx - 56, y, w: 112, title: view.prs === 'all' ? 'Every PR' : 'Your PRs', ids: [], dashed: true });
    edge('byhand-in', 'flow', [[cx, source.y], [cx, above.y + NODE_H]]);
  }

  const merge = placed.get('merge');
  if (merge && yourReview) {
    const you = add({ key: 'yours', x: merge.x - 54, y: under, w: 134, title: 'Your review', ids: ['merge'], dashed: true });
    const gx = gate.x + gate.w - 8;
    const cy = you.y + NODE_H / 2;
    edge('gate-you', 'flow', [[gx, gate.y + NODE_H], [gx, cy], [you.x, cy]]);
    label(gx - 6, gate.y + NODE_H + 22, 'risky', 'note', 'end');
    edge('you-merge', 'flow', [[you.x + you.w, cy], [merge.x + merge.w - 18, cy], [merge.x + merge.w - 18, merge.y + NODE_H]]);
  }
  const watch = placed.get('watch');
  if (watch && !short) {
    const revert = add({ key: 'revert', x: watch.x + watch.w / 2 - 60, y: under, w: 120, title: 'Revert', ids: ['watch'], dashed: true, bad: true });
    const cx = watch.x + watch.w / 2;
    edge('watch-revert', 'bad', [[cx, watch.y + NODE_H], [cx, revert.y]]);
    label(cx + 8, (watch.y + NODE_H + revert.y) / 2, 'main breaks', 'bad', 'start');
  }

  const width = Math.max(...nodes.map((n) => n.x + n.w), ...edges.flatMap((e) => e.points.map((p) => p[0])), frame ? frame.x + frame.w : 0) + PAD;
  return { width, height: bottom() + PAD, nodes, edges, labels, frame };
}
