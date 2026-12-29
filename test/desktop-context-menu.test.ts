import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { contextMenu, type Clicked } from '../desktop/src/context-menu.ts';

const at = (o: Partial<Clicked> = {}): Clicked => ({ isEditable: false, selectionText: '', linkURL: '', editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true }, ...o });
const shown = (o: Partial<Clicked>) => contextMenu(at(o), () => {}).map((i) => i.role ?? i.label ?? i.type);

describe('the desktop app\'s right-click menu', () => {
  it('copies selected text, and offers nothing on a bare page', () => {
    assert.deepEqual(shown({ selectionText: 'a stack trace' }), ['copy']);
    assert.deepEqual(shown({ selectionText: '  \n' }), []);
  });
  it('edits a field', () => {
    assert.deepEqual(shown({ isEditable: true }), ['cut', 'copy', 'paste', 'separator', 'selectAll']);
  });
  it('copies a link\'s address', () => {
    const copied: string[] = [];
    const [item] = contextMenu(at({ linkURL: 'https://github.com/acme/web/pull/1' }), (t) => copied.push(t));
    (item!.click as () => void)();
    assert.deepEqual(copied, ['https://github.com/acme/web/pull/1']);
    assert.deepEqual(shown({ selectionText: 'x', linkURL: 'https://a.test' }), ['copy', 'separator', 'Copy Link']);
  });
});
