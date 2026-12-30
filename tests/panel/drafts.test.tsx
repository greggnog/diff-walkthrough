import { render } from 'preact';
import { act } from 'preact/test-utils';
import { beforeEach, expect, test } from 'vitest';
import type {
  DraftView,
  ExtensionMessage,
  FileView,
  PanelMessage,
  WalkthroughView,
} from '../../src/extension/messages.ts';
import { App, type SavedState } from '../../src/panel/app.tsx';

let root: HTMLElement;
let sent: PanelMessage[];
let saved: SavedState | undefined;

function open(): void {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  const host = {
    send: (message: PanelMessage) => sent.push(message),
    load: () => saved,
    save: (state: SavedState) => (saved = state),
  };
  void act(() => render(<App host={host} />, root));
}

function receive(data: ExtensionMessage): void {
  void act(() => void window.dispatchEvent(new MessageEvent('message', { data })));
}
const text = () => root.textContent.replace(/\s+/g, ' ');
const find = (label: string) =>
  [...root.querySelectorAll('button')].find((item) =>
    (item.getAttribute('aria-label') ?? item.textContent).trim().startsWith(label),
  );
function click(label: string, init: MouseEventInit = {}): void {
  const button = find(label);
  if (!button) throw new Error(`There is no "${label}" button in: ${text()}`);
  void act(() => void button.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init })));
}
const input = () => root.querySelector<HTMLTextAreaElement>('#comment');
function write(value: string): void {
  void act(() => {
    input()!.value = value;
    input()!.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
}
function press(key: string, init: KeyboardEventInit = {}): void {
  void act(
    () =>
      void document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
      ),
  );
}
const lastSave = () => sent.findLast((message) => message.type === 'saveDraft');

const at = (line: number, startLine = line, side: 'before' | 'after' = 'after') => ({
  path: 'a.ts',
  side,
  startLine,
  line,
});
const draft = (more: Partial<DraftView> = {}): DraftView => ({
  id: '00000000-0000-4000-8000-000000000001',
  location: at(2),
  original: at(2),
  lineText: 'new();',
  body: 'Why?',
  ...more,
});
const file = (path = 'a.ts'): FileView => ({
  path,
  oldPath: path,
  kind: 'modified',
  adds: true,
  removes: true,
  canOpenFile: false,
  commentable: { before: [[1, 3]], after: [[1, 3]] },
  rows: [
    { type: 'context', oldLine: 1, newLine: 1, content: [{ text: 'first();' }] },
    { type: 'removed', oldLine: 2, content: [{ text: 'old();' }] },
    { type: 'added', newLine: 2, content: [{ text: 'new();' }] },
    { type: 'context', oldLine: 3, newLine: 3, content: [{ text: 'last();' }] },
    { type: 'context', oldLine: 4, newLine: 4, content: [{ text: 'far();' }] },
  ],
});
const walkthrough: WalkthroughView = {
  title: 'Pull request #7',
  details: '',
  agent: 'Scripted',
  state: 'complete',
  overview: { purpose: 'P', orderReason: 'O' },
  files: [{ path: 'a.ts', oldPath: 'a.ts', kind: 'modified' }],
  steps: [
    {
      step: {
        id: 's1',
        title: 'First',
        refs: [{ blockId: 'C1' }],
        status: 'ready',
        before: null,
        after: 'New.',
        why: { text: 'Because.', source: { kind: 'inferred' } },
        doubleCheck: ['Is `new` right?'],
      },
      files: [file()],
    },
    {
      step: { id: 's2', title: 'Second', refs: [{ blockId: 'C2' }], status: 'pending' },
      files: [file('b.ts')],
    },
  ],
  uncovered: [{ path: 'c.ts', reason: 'excluded', changedLines: 1, canShow: true }],
  visited: [],
  outdated: { walkthrough: false, steps: [] },
  isSaved: true,
};
function showDrafts(...drafts: DraftView[]): void {
  receive({ type: 'drafts', drafts, unreadable: 0 });
}
function show(...drafts: DraftView[]): void {
  receive({ type: 'showWalkthrough', walkthrough });
  showDrafts(...drafts);
  click('1.');
}

beforeEach(() => {
  sent = [];
  saved = undefined;
  open();
});

test('a comment is written on a line, and is a draft only after it is saved', () => {
  show();
  click('Comment on line 2');
  expect(document.activeElement).toBe(input());
  expect(text()).toContain('New comment on line 2 Not saved');
  expect(find('Save draft')!.disabled).toBe(true);
  write('Why this?');
  expect(lastSave()).toBeUndefined();
  click('Save draft');
  const { editorId, ...message } = lastSave()!;
  expect(message).toEqual({ type: 'saveDraft', location: at(2), body: 'Why this?' });
  showDrafts(draft({ body: 'Why this?' }));
  receive({ type: 'draftSaved', editorId });
  expect(input()).toBeNull();
  expect(text()).toContain('Your draft (line 2)Not posted');
  // The focus is not lost with the editor.
  expect((document.activeElement as HTMLElement).dataset.line).toBe('after-2');
});

test('a comment can cover several lines, by mouse or with the list', () => {
  show();
  click('Comment on line 3');
  click('Comment on line 1', { shiftKey: true });
  expect(text()).toContain('on lines 1 to 3');
  expect(root.querySelectorAll('tr.selected')).toHaveLength(3);
  const first = root.querySelector('select')!;
  void act(() => {
    first.value = '2';
    first.dispatchEvent(new Event('change', { bubbles: true }));
  });
  write('These');
  click('Save draft');
  expect(lastSave()?.location).toEqual(at(3, 2));
});

test('a comment that cannot be extended stays as it is, and says why', () => {
  show();
  click('Comment on line 2');
  click('Comment on old line 2', { shiftKey: true });
  expect(text()).toContain('cannot cover both removed lines and other lines');
  expect(text()).toContain('New comment on line 2');
  write('Kept');
  expect(text()).not.toContain('cannot be extended');
  click('Comment on old line 2', { shiftKey: true });
  expect(input()!.value).toBe('Kept');
  // A line that does fit still works, and the message goes away.
  click('Comment on line 3', { shiftKey: true });
  expect(text()).toContain('on lines 2 to 3');
  expect(text()).not.toContain('cannot be extended');

  // Another file, in another step: back to the comment, with the reason.
  click('2.');
  click('Comment on line 1', { shiftKey: true });
  expect(text()).toContain('it is in another part of the changes');
  expect(input()!.value).toBe('Kept');
});

test('a comment on a removed line is on the old version, which stays visible', () => {
  show();
  click('Result');
  expect(find('Comment on old line 2')).toBeUndefined();
  click('Changes');
  click('Comment on old line 2');
  expect(find('Result')!.disabled).toBe(true);
  write('Do we still need this?');
  click('Save draft');
  expect(lastSave()?.location).toEqual(at(2, 2, 'before'));
});

test('lines are reached with one Tab stop and the arrow keys', () => {
  show();
  const lines = [...root.querySelectorAll<HTMLButtonElement>('button.line')];
  expect(lines.map(({ tabIndex }) => tabIndex)).toEqual([0, -1, -1, -1]);
  // GitHub accepts no comment on line 4, and the row says so.
  expect(root.querySelector('.diff tbody tr:last-child')!.getAttribute('title')).toContain(
    'GitHub',
  );
  lines[0]!.focus();
  press('ArrowDown');
  press('ArrowDown');
  expect(document.activeElement).toBe(lines[2]);
  void act(() => (document.activeElement as HTMLElement).click());
  write('From the keyboard');
  press('Enter', { ctrlKey: true });
  expect(lastSave()?.body).toBe('From the keyboard');
});

test('unsaved text is kept between pages and while hidden, and is discarded only after asking', () => {
  show();
  click('Comment on line 2');
  write('Half a thought');
  click('2.');
  expect(text()).toContain('You are writing a comment that is not saved');
  click('Comment on line 1');
  expect(text()).toContain('Save or discard it first');
  expect(input()!.value).toBe('Half a thought');

  open();
  show();
  expect(input()!.value).toBe('Half a thought');
  click('Cancel');
  expect(input()).not.toBeNull();
  click('Keep it');
  click('Cancel');
  click('Discard');
  expect(input()).toBeNull();
  expect(lastSave()).toBeUndefined();
});

test('a refused draft keeps its text', () => {
  show();
  click('Comment on line 2');
  write('Text');
  click('Save draft');
  const { editorId } = lastSave()!;
  receive({
    type: 'draftSaved',
    editorId,
    problem: { message: 'The draft could not be saved.', whatToDo: 'Free some space.' },
  });
  expect(text()).toContain('Free some space.');
  expect(input()!.value).toBe('Text');
  expect(find('Save draft')!.disabled).toBe(false);
});

test('a draft can be edited, moved to another step, and deleted after asking', () => {
  show(draft());
  click('Edit');
  expect(input()!.value).toBe('Why?');
  click('Choose another line');
  click('2.');
  click('Comment on line 1');
  click('Save draft');
  expect(lastSave()).toMatchObject({
    draftId: draft().id,
    body: 'Why?',
    location: { ...at(1), path: 'b.ts' },
  });
  receive({ type: 'draftSaved', editorId: lastSave()!.editorId });
  click('1.');
  click('Delete');
  expect(sent.some(({ type }) => type === 'deleteDraft')).toBe(false);
  click('Delete');
  expect(sent.at(-1)).toEqual({ type: 'deleteDraft', draftId: draft().id });
});

test('all drafts are listed, with those that lost their lines', () => {
  const lost = draft({ body: 'About old code', original: at(90) });
  delete lost.location;
  show();
  receive({ type: 'drafts', drafts: [lost], unreadable: 1 });
  expect(text()).not.toContain('About old code');
  click('Your drafts (1)');
  for (const part of ['a.ts (line 90)', 'About old code', 'has no place in it', '1 saved draft']) {
    expect(text()).toContain(part);
  }
  click('Edit');
  write('Still true');
  click('Save draft');
  expect(lastSave()).toMatchObject({ body: 'Still true', draftId: lost.id });
  expect(lastSave()).not.toHaveProperty('location');
});

test('"Comment on this" fills in the text, and saves nothing by itself', () => {
  show();
  click('Comment on this');
  expect(input()!.value).toBe('Is `new` right?');
  expect(lastSave()).toBeUndefined();
  click('Save draft');
  expect(lastSave()).toMatchObject({ body: 'Is `new` right?', location: at(2, 2, 'before') });
});

test('changes that no step covers can be opened and commented on', () => {
  show();
  click('Not covered');
  click('Show the code of c.ts');
  expect(sent.at(-1)).toEqual({ type: 'showUncovered', path: 'c.ts' });
  receive({ type: 'uncoveredFile', file: file('c.ts') });
  click('Comment on line 2');
  write('And this?');
  click('Save draft');
  expect(lastSave()?.location).toEqual({ ...at(2), path: 'c.ts' });
});

test('text in drafts is never formatted, and hidden characters are shown', () => {
  show(draft({ body: '<img src=x> a\u202Eb' }));
  expect(root.querySelector('img')).toBeNull();
  expect(text()).toContain('<img src=x> aU+202Eb');
});

test('other kinds of changes have no comments', () => {
  receive({ type: 'showWalkthrough', walkthrough });
  click('1.');
  expect(find('Comment on')).toBeUndefined();
  expect(text()).not.toContain('Your drafts');
});
