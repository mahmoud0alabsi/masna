/** Where the home page remembers List or Cards, per browser. */
export const VIEW_KEY = 'sf:home-view';

export type HomeView = 'list' | 'cards';

/** Anything other than a saved "cards" means the default list. */
export function readView(raw: string | null): HomeView {
  return raw === 'cards' ? 'cards' : 'list';
}

/** Where the tasks tab remembers Board or List, per browser. */
export const TASKS_VIEW_KEY = 'sf:tasks-view';

export type TasksView = 'board' | 'list';

/** Anything other than a saved "board" means the default list. */
export function readTasksView(raw: string | null): TasksView {
  return raw === 'board' ? 'board' : 'list';
}
