import * as vscode from 'vscode';
import { WalkthroughError } from '../core/errors.ts';
import type { OpenRequest } from './review-controller.ts';

const SCHEME = 'diff-walkthrough';

/** Provides both versions of reviewed files as read-only documents, for VS Code's comparison view. */
export class ReviewedDocuments implements vscode.TextDocumentContentProvider {
  readonly #contents = new Map<string, string>();

  register(): vscode.Disposable {
    return vscode.workspace.registerTextDocumentContentProvider(SCHEME, this);
  }

  provideTextDocumentContent(uri: vscode.Uri): string | undefined {
    return this.#contents.get(uri.path);
  }

  /** Opens code in the editor. `reviewId` keeps the documents of different reviews apart. */
  async open(reviewId: string, root: vscode.Uri, request: OpenRequest): Promise<void> {
    const { target, path, before, after, line } = request;
    const position = new vscode.Position(Math.max(0, line - 1), 0);
    const selection = new vscode.Range(position, position);
    if (target === 'file') {
      try {
        await vscode.window.showTextDocument(vscode.Uri.joinPath(root, path), { selection });
      } catch (cause) {
        throw new WalkthroughError(
          `${path} could not be opened.`,
          'It may have been moved or deleted since the walkthrough was created. Open the comparison instead.',
          { cause },
        );
      }
      return;
    }
    await vscode.commands.executeCommand(
      'vscode.diff',
      this.#add(reviewId, 'before', path, before ?? ''),
      this.#add(reviewId, 'after', path, after ?? ''),
      `${path.slice(path.lastIndexOf('/') + 1)} (before and after)`,
      { selection, preview: true },
    );
  }

  /** Forgets the documents of a review whose panel was closed. */
  remove(reviewId: string): void {
    for (const key of this.#contents.keys()) {
      if (key.startsWith(`/${reviewId}/`)) this.#contents.delete(key);
    }
  }

  #add(reviewId: string, version: string, path: string, content: string): vscode.Uri {
    const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${reviewId}/${version}/${path}` });
    this.#contents.set(uri.path, content);
    return uri;
  }
}
