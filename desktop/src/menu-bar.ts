// What the menu bar icon says and which news becomes a notification. main.ts turns it into Electron's menu.
import type { Need, Status } from './status.ts';

const SHOWN = 5;
const MAX = 60;

export type Click =
  | { do: 'open'; path?: string }
  | { do: 'auto-merge'; on: boolean }
  | { do: 'notify' }
  | { do: 'login' }
  | { do: 'update' }
  | { do: 'quit' };

export interface Row {
  /** '-' is a line between groups. */
  label: string;
  /** Without one the row only informs. */
  click?: Click;
  checked?: boolean;
}

const short = (s: string) => (s.length > MAX ? `${s.slice(0, MAX - 1).trimEnd()}…` : s);
const LINE: Row = { label: '-' };

function headline(s: Status): string {
  if (s.state === 'starting') return 'Masna is starting…';
  if (s.state === 'down') return 'Masna is not running';
  if (s.state === 'signed-out') return 'Open Masna to sign in';
  if (s.agents.length) return s.agents.length === 1 ? '1 agent is working' : `${s.agents.length} agents are working`;
  return s.working ? 'Working on a task' : 'No agent is working';
}

const list = (items: { text: string; path: string }[]): Row[] => [
  ...items.slice(0, SHOWN).map((i): Row => ({ label: short(i.text), click: { do: 'open', path: i.path } })),
  ...(items.length > SHOWN ? [{ label: `${items.length - SHOWN} more…`, click: { do: 'open' } } as Row] : []),
];

/** `ready`: the new version is downloaded and checked, so one click installs it. */
export function menuRows(s: Status, o: { notify: boolean; login: boolean; update?: string; ready?: boolean }): Row[] {
  const merge: Row[] = {
    on: [{ label: 'Stop Auto-Merging', click: { do: 'auto-merge', on: false } } as Row],
    stopped: [{ label: 'Auto-merging is stopped' }, { label: 'Resume Auto-Merging…', click: { do: 'auto-merge', on: true } } as Row],
    env: [{ label: 'Auto-merging is stopped by MASNA_KILL_SWITCH' }],
    none: [],
  }[s.autoMerge ?? 'none'];
  return [
    { label: headline(s) },
    ...list(s.agents),
    LINE,
    ...(s.needs.length ? [{ label: 'Needs you' }, ...list(s.needs), LINE] : []),
    ...(o.update ? [{ label: o.ready ? `Restart to Update to ${o.update}` : `Get Masna ${o.update}…`, click: { do: 'update' } } as Row] : []),
    { label: 'Open Masna', click: { do: 'open' } },
    ...merge,
    LINE,
    { label: 'Notifications', checked: o.notify, click: { do: 'notify' } },
    { label: 'Start at Login', checked: o.login, click: { do: 'login' } },
    LINE,
    { label: 'Quit Masna', click: { do: 'quit' } },
  ];
}

/** The number beside the icon; nothing when nothing waits. */
export const countLabel = (s: Status): string => (s.needs.length ? String(s.needs.length) : '');

export interface News {
  title: string;
  body: string;
  path?: string;
  /** What a click does instead of opening the window. */
  click?: Click;
}

/** Announces each thing that starts waiting for the person once. What already waited at the start is not news. */
export class NewsDesk {
  private known: Set<string> | null = null;

  next(s: Status): News[] {
    if (s.state !== 'up') return []; // keep what is known: a restart of Masna is not news either
    const before = this.known;
    this.known = new Set(s.needs.map((n) => n.key));
    if (!before) return [];
    const fresh = s.needs.filter((n: Need) => !before.has(n.key));
    if (fresh.length > 3) return [{ title: 'Masna needs you', body: `${fresh.length} things wait for you.` }];
    return fresh.map((n) => ({ title: `${n.project} needs you`, body: n.text, path: n.path }));
  }
}
