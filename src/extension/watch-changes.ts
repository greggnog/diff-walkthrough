import * as vscode from 'vscode';
import type { GitRepository } from './repository.ts';

const QUIET_PERIOD = 500;

/**
 * Calls back after files are saved or the repository changes. VS Code's Git extension already watches the
 * folder, including changes made by other programs, so this does not watch it a second time.
 */
export function watchChanges(
  repository: GitRepository,
  onChange: () => Promise<void>,
): vscode.Disposable {
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;

  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await onChange();
    } finally {
      running = false;
      if (again) {
        again = false;
        schedule();
      }
    }
  };
  // Several files are often saved together, so wait until it is quiet.
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), QUIET_PERIOD);
  };

  const folder = `${repository.rootUri.path.replace(/\/$/, '')}/`;
  const listeners = [
    repository.state.onDidChange(schedule),
    vscode.workspace.onDidSaveTextDocument(({ uri }) => {
      if (uri.scheme === repository.rootUri.scheme && uri.path.startsWith(folder)) schedule();
    }),
  ];
  return new vscode.Disposable(() => {
    clearTimeout(timer);
    for (const listener of listeners) listener.dispose();
  });
}
