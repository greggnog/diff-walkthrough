import { strict as assert } from 'node:assert';
import * as vscode from 'vscode';
import type { TestAccess } from '../../src/extension/extension.ts';
import { findPanel, until, useScriptedAgent } from './scripted-agent.ts';

// Runs inside VS Code, in a new sample repository, through `npm run test:vscode`.

suite('Open a Saved Walkthrough', () => {
  let access: TestAccess;
  let runs = 0;

  const closeTabs = async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await until('the panel to close', () => !findPanel());
  };

  suiteSetup(async () => {
    access = await useScriptedAgent(() => runs++);
    await closeTabs();
    await access.store!.deleteAll();
  });

  test('reopens in under 2 seconds with progress, and never calls the agent', async () => {
    await vscode.commands.executeCommand('diffWalkthrough.reviewUncommitted');
    await until('the panel', findPanel);
    const created = access.latestController()!;
    await created.handle({
      type: 'start',
      agentId: 'a',
      excludedPaths: ['package-lock.json'],
      note: '',
      prompts: [],
    });
    await created.handle({ type: 'visitStep', stepId: 's1' });
    assert.equal(runs, 1);
    await closeTabs();

    const { walkthroughs } = await access.store!.list();
    assert.equal(walkthroughs.length, 1);
    assert.equal(walkthroughs[0]!.visited, 1);
    const started = performance.now();
    await vscode.commands.executeCommand('diffWalkthrough.openSaved', walkthroughs[0]!.id);
    await until('the panel', findPanel);
    assert.ok(performance.now() - started < 2000, 'It opened in under 2 seconds');
    assert.notEqual(access.latestController(), created);
    assert.equal(access.latestController()!.savedId, walkthroughs[0]!.id);
    assert.equal(runs, 1);
  });

  test('shows a walkthrough that is already open, instead of opening it twice', async () => {
    const open = access.latestController()!;
    await vscode.commands.executeCommand('diffWalkthrough.openSaved', open.savedId);
    assert.equal(access.latestController(), open);
  });
});
