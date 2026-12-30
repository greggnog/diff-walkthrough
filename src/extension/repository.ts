import * as vscode from 'vscode';
import { WalkthroughError } from '../core/errors.ts';

/** The parts that are used of the API of VS Code's built-in Git extension. */
interface GitExtension {
  readonly enabled: boolean;
  getAPI(version: 1): GitApi;
}

interface GitApi {
  readonly state: 'uninitialized' | 'initialized';
  readonly onDidChangeState: vscode.Event<GitApi['state']>;
  readonly git: { readonly path: string };
  readonly repositories: GitRepository[];
}

export interface GitRepository {
  readonly rootUri: vscode.Uri;
  readonly state: { readonly onDidChange: vscode.Event<void> };
}

export interface SelectedRepository {
  repository: GitRepository;
  gitPath: string;
}

/**
 * Finds the repository to review, and asks when there are several. Returns undefined if the developer
 * cancels. `sourceControl` is set when the command was started from a repository's own title bar.
 */
export async function selectRepository(
  sourceControl?: Pick<vscode.SourceControl, 'rootUri'>,
): Promise<SelectedRepository | undefined> {
  const api = await getGitApi();
  const select = (repository: GitRepository) => ({ repository, gitPath: api.git.path });

  const root = sourceControl?.rootUri?.toString();
  const requested = api.repositories.find(({ rootUri }) => rootUri.toString() === root);
  if (requested) return select(requested);

  const [first, ...others] = api.repositories;
  if (!first) {
    throw new WalkthroughError(
      'No Git repository is open.',
      'Open a folder that is in a Git repository, then try again.',
    );
  }
  if (others.length === 0) return select(first);
  const chosen = await vscode.window.showQuickPick(
    api.repositories.map((repository) => ({
      label: vscode.workspace.asRelativePath(repository.rootUri, false),
      description: repository.rootUri.fsPath,
      repository,
    })),
    { title: 'Choose a repository to review' },
  );
  return chosen && select(chosen.repository);
}

/** Finds the open repository that a saved walkthrough belongs to. */
export async function findRepository(repoRoot: string): Promise<SelectedRepository> {
  const api = await getGitApi();
  const repository = api.repositories.find(({ rootUri }) => rootUri.fsPath === repoRoot);
  if (repository) return { repository, gitPath: api.git.path };
  throw new WalkthroughError(
    'The repository of this walkthrough is not open.',
    `Open ${repoRoot} in VS Code, then try again.`,
  );
}

/** The Git that VS Code uses, even when no repository is open. */
export async function getGitPath(): Promise<string> {
  const git = await vscode.extensions.getExtension<GitExtension>('vscode.git')?.activate();
  return git?.enabled ? git.getAPI(1).git.path : 'git';
}

async function getGitApi(): Promise<GitApi> {
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  const git = extension && (await extension.activate());
  if (!git?.enabled) {
    throw new WalkthroughError(
      "VS Code's Git support is turned off.",
      'Turn on the built-in Git extension and the "git.enabled" setting, then try again.',
    );
  }
  const api = git.getAPI(1);
  if (api.state !== 'initialized') {
    await new Promise<void>((resolve) => {
      const listener = api.onDidChangeState((state) => {
        if (state !== 'initialized') return;
        listener.dispose();
        resolve();
      });
    });
  }
  return api;
}
