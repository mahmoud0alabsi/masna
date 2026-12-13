/** Where the home page remembers List or Cards, per browser. */
export const VIEW_KEY = 'sf:home-view';

export type HomeView = 'list' | 'cards';

/** Anything other than a saved "cards" means the default list. */
export function readView(raw: string | null): HomeView {
  return raw === 'cards' ? 'cards' : 'list';
}
