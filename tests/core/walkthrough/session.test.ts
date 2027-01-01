import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { rangeOf } from '../../../src/core/walkthrough/check-outline.ts';
import {
  walkthroughSchema,
  type Background,
  type CodeReference,
  type Walkthrough,
} from '../../../src/core/walkthrough/model.ts';
import { WalkthroughSession } from '../../../src/core/walkthrough/session.ts';
import { changeSet, files } from '../../fixtures/changes.ts';

interface Call {
  tool: string;
  input: Record<string, unknown>;
}

const valid = JSON.parse(
  readFileSync(new URL('../../fixtures/tool-calls/valid.json', import.meta.url), 'utf8'),
) as [Call, Call, Call];
const [outline, first, second] = valid;

function start(background: Background = { prompts: [] }) {
  const updates: Walkthrough[] = [];
  const session = new WalkthroughSession({
    changeSet,
    background,
    files,
    agent: { kind: 'claude-code', model: 'Scripted' },
    onUpdate: (walkthrough) => updates.push(walkthrough),
  });
  session.start();
  const send = ({ tool, input }: Call) =>
    session.tools.find((candidate) => candidate.name === tool)!.handler(input);
  return { session, updates, send };
}

const change = (call: Call, input: Record<string, unknown>): Call => ({
  ...call,
  input: { ...call.input, ...input },
});
const steps = (...refs: unknown[][]) =>
  change(outline, {
    steps: refs.map((ref, index) => ({ id: `s${index + 1}`, title: 'Title', refs: ref })),
  });

/** SC-001: every changed line is in one ready step, or listed as uncovered, and never both. */
function expectFullCoverage(walkthrough: Walkthrough) {
  const blocks = walkthrough.changeSet.files.flatMap((file) => file.blocks);
  const seen: string[] = [];
  const add = (ref: CodeReference) => {
    const { from, to } = rangeOf(
      ref,
      blocks.find((block) => block.id === ref.blockId)!,
    );
    for (let position = from; position <= to; position++) seen.push(`${ref.blockId}.${position}`);
  };
  walkthrough.steps
    .filter((step) => step.status === 'ready')
    .forEach((step) => step.refs.forEach(add));
  walkthrough.uncovered.forEach((item) => 'blockId' in item && add(item));
  const all = blocks.flatMap((block) => block.lines.map((_, index) => `${block.id}.${index + 1}`));
  expect(seen.sort()).toEqual(all.sort());
}

describe('a valid walkthrough', () => {
  test('is built step by step, in a fixed order', async () => {
    const { session, updates, send } = start();
    for (const call of [outline, second, first])
      expect(await send(call)).toMatchObject({ isError: false });

    expect(updates.map((update) => update.state)).toEqual([
      'outlining',
      'explaining',
      'explaining',
      'complete',
    ]);
    expect(updates[2]?.steps.map((step) => [step.id, step.status])).toEqual([
      ['s1', 'pending'],
      ['s2', 'ready'],
    ]);
    const { walkthrough } = session;
    expect(walkthroughSchema.parse(walkthrough)).toEqual(walkthrough);
    expectFullCoverage(walkthrough);
    expect(walkthrough.uncovered).toEqual([
      { blockId: 'C3', reason: 'generated' },
      { path: 'logo.png', reason: 'binary' },
      { path: 'empty.txt', reason: 'no changed lines' },
    ]);
  });

  test('can split a block between steps', async () => {
    const { session, send } = start();
    const split = steps(
      [{ blockId: 'C2', from: 1, to: 2 }],
      [{ blockId: 'C1' }, { blockId: 'C2', from: 3 }],
    );
    expect((await send(split)).isError).toBe(false);
    session.end();
    expectFullCoverage(session.walkthrough);
  });
});

describe('outlines that are refused', () => {
  test.each([
    ['an unknown block', steps([{ blockId: 'C9' }]), 'no block C9'],
    ['a block that was left out', steps([{ blockId: 'C3' }]), 'no block C3'],
    ['a range past the end', steps([{ blockId: 'C2', from: 2, to: 5 }]), 'positions 1 to 4'],
    ['a backwards range', steps([{ blockId: 'C2', from: 3, to: 2 }]), 'not a valid range'],
    [
      'a line used twice',
      steps([{ blockId: 'C2' }], [{ blockId: 'C2', from: 4 }]),
      'used by steps s1 and s2',
    ],
    [
      'a line used twice in one step',
      steps([{ blockId: 'C2' }, { blockId: 'C2' }]),
      'used twice by step s1',
    ],
    ['no steps', change(outline, { steps: [] }), 'steps'],
    ['a missing purpose', change(outline, { purpose: ' ' }), 'purpose'],
    ['the wrong shape', change(outline, { steps: 'all of it' }), 'steps'],
  ])('%s', async (_, call, message) => {
    const { session, send } = start();
    const result = await send(call);
    expect(result.isError).toBe(true);
    expect(result.text).toContain(message);
    expect(session.walkthrough.state).toBe('outlining');
    expect((await send(outline)).isError).toBe(false);
  });

  test('duplicate step IDs', async () => {
    const { send } = start();
    const call = change(outline, {
      steps: ['C1', 'C2'].map((blockId) => ({ id: 's1', title: 'Title', refs: [{ blockId }] })),
    });
    expect((await send(call)).text).toContain('s1 is used more than once');
  });

  test('a second outline', async () => {
    const { session, send } = start();
    await send(outline);
    expect((await send(steps([{ blockId: 'C1' }]))).isError).toBe(true);
    expect(session.walkthrough.steps).toHaveLength(2);
  });
});

test('lines left over are reported twice, then listed as not covered', async () => {
  const { session, send } = start();
  const partial = steps([{ blockId: 'C2', from: 2, to: 3 }]);
  for (let reply = 1; reply <= 2; reply++) {
    const { text, isError } = await send(partial);
    expect(isError).toBe(true);
    for (const missing of ['- C1\n', 'C2 positions 1-1', 'C2 positions 4-4']) {
      expect(`${text}\n`).toContain(missing);
    }
  }
  expect((await send(partial)).isError).toBe(false);
  await send(change(first, { id: 's1' }));
  expect(session.walkthrough.state).toBe('complete');
  expect(session.walkthrough.uncovered).toContainEqual({
    blockId: 'C1',
    reason: 'not explained by the agent',
  });
  expectFullCoverage(session.walkthrough);
});

describe('steps that are refused', () => {
  const long = 'word '.repeat(90);
  test.each([
    [
      'more than two sentences',
      change(first, { after: 'One. Two. Three.' }),
      'at most 2 sentences',
    ],
    ['more than 400 characters', change(first, { after: long }), 'at most 400 characters'],
    [
      'no old behavior for removed lines',
      change(second, { before: null }),
      'describe the old behavior',
    ],
    ['a missing part', change(first, { why: undefined }), 'why'],
    ['an empty explanation', change(first, { after: '' }), 'after'],
  ])('%s: once is reported, twice fails the step', async (_, call, message) => {
    const { session, send } = start();
    await send(outline);
    expect((await send(call)).text).toContain(message);
    expect(session.walkthrough.steps.every((step) => step.status === 'pending')).toBe(true);
    expect((await send(call)).text).toContain('too many times');
    expect(session.walkthrough.steps.map((step) => step.status)).toContain('failed');
    expect((await send(call)).isError).toBe(true);
    session.end();
    expect(session.walkthrough.uncovered.some((item) => item.reason === 'step failed')).toBe(true);
    expectFullCoverage(session.walkthrough);
  });

  test('steps before the outline, unknown steps, and repeated steps', async () => {
    const { session, send } = start();
    expect((await send(first)).text).toContain('submit_outline first');
    await send(outline);
    expect((await send(change(first, { id: 's9' }))).text).toContain('no such step');
    expect((await send({ tool: 'submit_step', input: {} })).text).toContain('no such step');
    await send(first);
    expect((await send(change(first, { after: 'Different.' }))).text).toContain('already ready');
    expect(session.walkthrough.steps[0]).toMatchObject({ after: first.input['after'] });
  });

  test('code in backticks does not count as sentences', async () => {
    const { send } = start();
    await send(outline);
    const after = 'Calls `a. B. C. D.` and version 2.5 of `x.y()`. Then it stops.';
    expect((await send(change(first, { after }))).isError).toBe(false);
  });
});

describe('sources of reasons', () => {
  const background: Background = {
    note: 'Uploads fail on slow networks',
    prompts: [
      { conversationId: 'p1', time: '2026-01-03T10:00:00Z', text: 'Please retry failed uploads' },
    ],
  };
  const source = (kind: string, location: string, quote: string) => ({ kind, location, quote });

  test.each([
    ['a commit', source('commit', 'abcdef1', 'The server drops connections.'), 'abcdef1234567890'],
    [
      'a comment across lines',
      source('comment', 'src/retry.ts', 'the server often drops'),
      'src/retry.ts',
    ],
    ['a note', source('note', '', 'fail on slow networks'), ''],
    ['a short but whole line', source('commit', 'abcdef1', 'Retry uploads'), 'abcdef1234567890'],
    ['a prompt', source('prompt', 'p1', 'retry failed uploads'), 'p1'],
    [
      'a commit that is named wrongly',
      source('commit', 'the commit message', 'The server drops connections.'),
      'abcdef1234567890',
    ],
    ['a prompt that is named wrongly', source('prompt', 'p2', 'retry failed uploads'), 'p1'],
  ])('%s is accepted when the quote is there', async (_, given, location) => {
    const { session, send } = start(background);
    await send(outline);
    await send(change(first, { why: { text: 'Reason.', source: given } }));
    expect(session.walkthrough.steps[0]).toMatchObject({ why: { source: { ...given, location } } });
  });

  test.each([
    ['an invented quote', source('commit', 'abcdef1', 'Requested by legal')],
    ['a file that is not available', source('document', '.env', 'the server often drops')],
    ['a quote from another kind of source', source('prompt', 'p1', 'The server drops')],
    ['a quote with no content', source('note', '', '// ')],
    ['a word that could match by chance', source('comment', 'src/retry.ts', 'server')],
  ])('%s becomes inferred', async (_, given) => {
    const { session, send } = start(background);
    await send(outline);
    const result = await send(change(first, { why: { text: 'Reason.', source: given } }));
    expect(result).toMatchObject({ isError: false });
    expect(result.text).toContain('shown as inferred');
    expect(session.walkthrough.steps[0]).toMatchObject({ why: { source: { kind: 'inferred' } } });
  });
});

describe('ending early', () => {
  test('keeps finished steps when cancelled, and accepts nothing more', async () => {
    const { session, send } = start();
    await send(outline);
    await send(first);
    session.stop();
    expect((await send(second)).isError).toBe(true);
    expect(session.walkthrough.state).toBe('incomplete');
    expect(session.walkthrough.steps.map((step) => step.status)).toEqual(['ready', 'pending']);
    // What was not explained has to be listed, or the reviewer could think that it was.
    expect(session.walkthrough.uncovered).toContainEqual({
      blockId: 'C1',
      reason: 'walkthrough stopped',
    });
    expectFullCoverage(session.walkthrough);
  });

  test('ignores a step that was still being checked when cancelled', async () => {
    const { session, send } = start();
    await send(outline);
    const pending = send(first);
    session.stop();
    expect((await pending).isError).toBe(true);
    expect(session.walkthrough.steps[0]?.status).toBe('pending');
  });

  test('marks steps that the agent never explained as failed', async () => {
    const { session, send } = start();
    await send(outline);
    await send(first);
    session.end();
    expect(session.walkthrough.state).toBe('complete');
    expect(session.walkthrough.uncovered).toContainEqual({ blockId: 'C1', reason: 'step failed' });
    expectFullCoverage(session.walkthrough);
  });

  test('is incomplete when there was no outline', () => {
    const { session } = start();
    expect(session.walkthrough.uncovered).not.toContainEqual({
      blockId: 'C1',
      reason: 'walkthrough stopped',
    });
    session.end();
    expect(session.walkthrough.state).toBe('incomplete');
    expectFullCoverage(session.walkthrough);
  });
});
