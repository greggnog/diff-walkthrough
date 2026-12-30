import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { LoadCheck } from './load-check.ts';
import { panelMessageSchema, type ExtensionMessage, type PanelMessage } from './messages.ts';

export interface PanelHost extends vscode.Disposable {
  post(message: ExtensionMessage): void;
  /** Brings the panel to the front. */
  show(): void;
}

export interface PanelHostOptions {
  title: string;
  extensionUri: vscode.Uri;
  onMessage: (message: PanelMessage) => Promise<void>;
  onUnexpectedError: (error: unknown) => void;
  /** The page did not load, so the panel is blank. */
  onLoadFailed: () => void;
  onClose: () => void;
}

/**
 * Opens the walkthrough panel. VS Code discards the page while the panel is hidden. The page asks for the
 * current state with a `ready` message each time it loads, so nothing is lost.
 */
export function openPanel(options: PanelHostOptions): PanelHost {
  const { title, extensionUri, onMessage, onUnexpectedError, onLoadFailed, onClose } = options;
  const dist = vscode.Uri.joinPath(extensionUri, 'dist');
  const panel = vscode.window.createWebviewPanel(
    'diffWalkthrough',
    title,
    vscode.ViewColumn.Active,
    { enableScripts: true, localResourceRoots: [dist] },
  );
  panel.webview.html = createPage(panel.webview, dist, title);
  const loadCheck = new LoadCheck(onLoadFailed);
  loadCheck.setVisible(panel.visible);
  panel.onDidChangeViewState(() => {
    loadCheck.setVisible(panel.visible);
  });
  panel.webview.onDidReceiveMessage((data: unknown) => {
    loadCheck.stop();
    const message = panelMessageSchema.safeParse(data);
    if (!message.success) {
      onUnexpectedError(new Error(`Invalid message from the panel: ${message.error.message}`));
      return;
    }
    onMessage(message.data).catch(onUnexpectedError);
  });
  panel.onDidDispose(() => {
    loadCheck.stop();
    onClose();
  });
  return {
    // Resolves to false while the panel is hidden, which is fine: it asks for the state when shown again.
    post: (message) => void panel.webview.postMessage(message),
    show: () => {
      panel.reveal();
    },
    dispose: () => {
      panel.dispose();
    },
  };
}

export function createPage(
  webview: Pick<vscode.Webview, 'asWebviewUri' | 'cspSource'>,
  dist: vscode.Uri,
  title: string,
): string {
  const nonce = randomBytes(16).toString('hex');
  const file = (name: string) =>
    escapeHtml(webview.asWebviewUri(vscode.Uri.joinPath(dist, name)).toString());
  const policy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src ${webview.cspSource}`,
    // These two are not covered by default-src.
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy)}">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)}</title>
    <link rel="stylesheet" href="${file('panel.css')}">
  </head>
  <body>
    <div id="root"></div>
    <script type="module" nonce="${nonce}" src="${file('panel.js')}"></script>
  </body>
</html>`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
