import { render } from 'preact';
import { App, type SavedState } from './app.tsx';
import './styles.css';

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): SavedState | undefined;
  setState(state: SavedState): void;
};

const vscode = acquireVsCodeApi();
render(
  <App
    host={{
      send: (message) => vscode.postMessage(message),
      load: () => vscode.getState(),
      save: (state) => vscode.setState(state),
    }}
  />,
  document.getElementById('root')!,
);
