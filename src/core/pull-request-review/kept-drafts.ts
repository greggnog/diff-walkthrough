import type { SavedSummary } from '../store/walkthrough-store.ts';
import { isSamePullRequest, type DraftComment, type PullRequestId } from './model.ts';

type Saved = Pick<SavedSummary, 'id' | 'source'>;

export interface PullRequestDrafts {
  pullRequest: PullRequestId;
  /** When one of them was last edited. */
  updatedAt: string;
  drafts: DraftComment[];
}

/** Pull requests whose drafts would otherwise not be listed anywhere. */
export function withoutWalkthrough(saved: Saved[], drafts: DraftComment[]): PullRequestDrafts[] {
  const groups: PullRequestDrafts[] = [];
  for (const draft of drafts) {
    if (saved.some(({ source }) => isOf(source, draft))) continue;
    const group = groups.find(({ pullRequest }) => isSamePullRequest(pullRequest, draft));
    if (group) {
      group.drafts.push(draft);
      if (draft.updatedAt > group.updatedAt) group.updatedAt = draft.updatedAt;
    } else {
      const { owner, repo, number, updatedAt } = draft;
      groups.push({ pullRequest: { owner, repo, number }, updatedAt, drafts: [draft] });
    }
  }
  return groups;
}

/** The drafts that are deleted with a walkthrough, because it is the last one of their pull request. */
export function draftsDeletedWith(
  id: string,
  saved: Saved[],
  drafts: DraftComment[],
): DraftComment[] {
  const source = saved.find((walkthrough) => walkthrough.id === id)?.source;
  if (source?.kind !== 'pullRequest') return [];
  if (saved.some((other) => other.id !== id && isOf(other.source, source))) return [];
  return drafts.filter((draft) => isSamePullRequest(draft, source));
}

const isOf = (source: Saved['source'], pullRequest: PullRequestId): boolean =>
  source.kind === 'pullRequest' && isSamePullRequest(source, pullRequest);
