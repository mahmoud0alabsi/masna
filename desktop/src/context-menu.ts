// What a right click offers. Electron shows no menu of its own, so text could not be copied with
// the mouse. Pure, so it is tested without a window.

/** The part of Electron's menu item this uses: the root package's tests have no Electron to import. */
export interface Item {
  role?: 'cut' | 'copy' | 'paste' | 'selectAll';
  type?: 'separator';
  label?: string;
  enabled?: boolean;
  click?: () => void;
}

export interface Clicked {
  isEditable: boolean;
  selectionText: string;
  linkURL: string;
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean };
}

export function contextMenu(at: Clicked, copyText: (text: string) => void): Item[] {
  const selected = at.selectionText.trim() !== '';
  const edit: Item[] = at.isEditable
    ? [
        { role: 'cut', enabled: at.editFlags.canCut },
        { role: 'copy', enabled: at.editFlags.canCopy },
        { role: 'paste', enabled: at.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: at.editFlags.canSelectAll },
      ]
    : selected
      ? [{ role: 'copy' }]
      : [];
  const link: Item[] = at.linkURL ? [{ label: 'Copy Link', click: () => copyText(at.linkURL) }] : [];
  return edit.length && link.length ? [...edit, { type: 'separator' }, ...link] : [...edit, ...link];
}
