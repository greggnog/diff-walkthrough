import * as vscode from 'vscode';
import type { GetSession, GitHubSession } from '../github/client.ts';
import { GitHubError } from '../github/errors.ts';

const PROVIDER = 'github';
/** The narrowest permission that can read private pull requests. Explained in research.md (R3). */
const SCOPES = ['repo'];

/** Signs in with VS Code's own GitHub account. The token stays with VS Code, and is asked for each time. */
export const gitHubSignIn = {
  /** Asks the developer to sign in, if they have not yet. */
  async signIn(): Promise<void> {
    await request({ createIfNone: true });
  },

  /** Asks them to sign in again, after GitHub refused the current session. */
  async renew(): Promise<void> {
    await request({ forceNewSession: true });
  },

  /** After a request failed because of the sign-in: allows it again, or replaces one that GitHub refused. */
  async restore(): Promise<void> {
    const current = await request({ silent: true });
    await request(current ? { forceNewSession: true } : { createIfNone: true });
  },

  /** Never shows anything. */
  getSession: (async (): Promise<GitHubSession> => {
    const session = await request({ silent: true });
    if (session) return { token: session.accessToken, account: session.account.label };
    throw signedOut();
  }) satisfies GetSession,
};

async function request(options: vscode.AuthenticationGetSessionOptions) {
  try {
    return await vscode.authentication.getSession(PROVIDER, SCOPES, options);
  } catch (error) {
    throw signedOut(error);
  }
}

function signedOut(cause?: unknown): GitHubError {
  return new GitHubError(
    'sign-in',
    'You are not signed in to GitHub.',
    'Run "Walk Through a Pull Request" again, and allow the sign-in.',
    { cause },
  );
}
