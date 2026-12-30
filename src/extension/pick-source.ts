import * as vscode from 'vscode';
import { WalkthroughError } from '../core/errors.ts';
import {
  listBranches,
  listCommits,
  shortName,
  suggestBase,
  type Branch,
} from '../core/git/refs.ts';
import type { RunGit } from '../core/git/run-git.ts';

const pickerOptions = { matchOnDescription: true, matchOnDetail: true };

/** Asks for a branch and its base. Returns undefined if the developer cancels. */
export async function pickBranch(git: RunGit): Promise<{ head: string; base: string } | undefined> {
  const listed = await listBranches(git);
  const { branches } = listed;
  if (branches.length < 2) {
    throw new WalkthroughError(
      'There is no other branch to compare with.',
      'Create or fetch another branch, or review a commit or your uncommitted changes instead.',
    );
  }
  const head = await vscode.window.showQuickPick(
    branches.map((branch) => toItem(branch, branch.isCurrent ? 'current branch' : undefined)),
    { ...pickerOptions, title: 'Choose a branch to review (1 of 2)' },
  );
  if (!head) return undefined;

  const suggested = suggestBase(listed, head.ref);
  const bases = branches
    .filter(({ ref }) => ref !== head.ref)
    .sort((a, b) => Number(b.ref === suggested) - Number(a.ref === suggested));
  const base = await vscode.window.showQuickPick(
    bases.map((branch) => toItem(branch, branch.ref === suggested ? 'suggested' : undefined)),
    {
      ...pickerOptions,
      title: `Choose the branch that ${head.label} will be merged into (2 of 2)`,
    },
  );
  return base && { head: head.ref, base: base.ref };
}

function toItem({ ref, age, subject }: Branch, note?: string) {
  return {
    label: shortName(ref),
    description: note ? `${note}, ${age}` : age,
    detail: subject,
    ref,
  };
}

/** Asks for a commit. Returns its ID, or the name that was typed, or undefined if cancelled. */
export async function pickCommit(git: RunGit): Promise<string | undefined> {
  const enter = { label: '$(edit) Enter a commit ID…', alwaysShow: true, sha: undefined };
  const commits = (await listCommits(git)).map(({ sha, subject, author, age }) => ({
    label: subject || '(no message)',
    description: `${sha.slice(0, 7)}, ${author}, ${age}`,
    sha,
  }));
  const chosen = await vscode.window.showQuickPick([...commits, enter], {
    ...pickerOptions,
    title: 'Choose a commit to review',
    placeHolder: 'The newest commits on the current branch',
  });
  if (!chosen) return undefined;
  if (chosen.sha !== undefined) return chosen.sha;
  const typed = await vscode.window.showInputBox({
    title: 'Enter a commit ID',
    prompt: 'The full or shortened ID of any commit in this repository',
  });
  return typed?.trim() || undefined;
}
