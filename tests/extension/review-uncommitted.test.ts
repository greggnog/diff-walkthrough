import { strict as assert } from 'node:assert';
import * as vscode from 'vscode';
import type { TestAccess } from '../../src/extension/extension.ts';
import { findPanel, findTab, until, useScriptedAgent } from './scripted-agent.ts';

// Runs inside VS Code, in a new sample repository, through `npm run test:vscode`.

const COMMAND = 'diffWalkthrough.reviewUncommitted';

suite('Walk Through Uncommitted Changes', () => {
  let access: TestAccess;
  let runs = 0;

  suiteSetup(async () => {
    access = await useScriptedAgent(() => runs++);
  });

  test('opens the panel, and sends nothing before Start', async () => {
    await vscode.commands.executeCommand(COMMAND);
    await until('the panel', findPanel);
    assert.ok(access.latestController());
    assert.equal(runs, 0);
  });

  test('creates a walkthrough, and opens the comparison only on request', async () => {
    const controller = access.latestController()!;
    await controller.handle({
      type: 'start',
      agentId: 'a',
      excludedPaths: ['package-lock.json'],
      note: '',
      prompts: [],
    });
    assert.equal(runs, 1);
    const isDiff = (input: unknown) => input instanceof vscode.TabInputTextDiff;
    assert.equal(findTab(isDiff), undefined);

    const request = { type: 'openInEditor', stepId: 's1', path: 'src/upload.ts' } as const;
    await controller.handle({ ...request, target: 'comparison' });
    const tab = await until('the comparison', () => findTab(isDiff));
    const { original, modified } = tab.input as vscode.TabInputTextDiff;
    const [before, after] = await Promise.all(
      [original, modified].map((uri) => vscode.workspace.openTextDocument(uri)),
    );
    assert.ok(!before!.getText().includes('withRetry'));
    assert.ok(after!.getText().includes('withRetry'));

    await controller.handle({ ...request, target: 'file' });
    const isFile = () => vscode.window.activeTextEditor?.document.uri.scheme === 'file';
    await until('the file', isFile);
  });

  test('cannot let a workspace choose which program to run as Claude Code', () => {
    const setting = vscode.workspace.getConfiguration('diffWalkthrough').inspect('claudePath');
    assert.equal(setting?.workspaceValue, undefined);
  });
});
