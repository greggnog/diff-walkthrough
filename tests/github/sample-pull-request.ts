import { GitHubClient } from '../../src/github/client.ts';
import { readPullRequest } from '../../src/github/read-pull-request.ts';
import { sampleRepo } from '../fixtures/sample-repo.ts';
import { asRemote, id, temporaryFolder } from './local-remote.ts';
import {
  COMMITS,
  getSession,
  json,
  link,
  PULL,
  pullRequestAnswer,
  scriptedGitHub,
} from './scripted-github.ts';

interface Changes {
  answer?: Record<string, unknown>;
  mergeBase?: string;
  /** Answers to other requests, or different answers to the same ones. */
  answers?: Parameters<typeof scriptedGitHub>[0];
  prepare?: (repo: string) => void;
}

/** The sample repository's "feature" branch, as a pull request into "main". */
export function samplePullRequest({ answer, mergeBase, answers, prepare }: Changes = {}) {
  const repo = sampleRepo();
  prepare?.(repo);
  const folder = temporaryFolder();
  const [base, head] = [id(repo, 'main'), id(repo, 'feature')];
  const repository = { name: 'uploads', owner: { login: 'octo' } };
  const pull = json(
    pullRequestAnswer({
      base: { ref: 'main', sha: base, repo: repository },
      head: { ref: 'feature', sha: head, repo: { name: 'uploads', owner: { login: 'sam' } } },
      ...answer,
    }),
  );
  const { sendRequest, requests } = scriptedGitHub({
    [PULL]: pull,
    [COMMITS]: json([{ sha: head, commit: { message: 'Limit uploads to 100 files' } }]),
    [`/repos/octo/uploads/compare/${base}...${head}`]: json({
      merge_base_commit: { sha: mergeBase ?? id(repo, 'main~1') },
    }),
    ...answers,
  });
  const client = new GitHubClient(getSession, sendRequest);
  const read = () => readPullRequest({ client, getSession, link, folder, remote: asRemote(repo) });
  return { repo, folder, read, client, requests, head };
}
