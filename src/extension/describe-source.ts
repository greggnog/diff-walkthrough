import { shortName } from '../core/git/refs.ts';
import type { ChangeSet } from '../core/walkthrough/model.ts';

export interface SourceDescription {
  /** Short enough for a tab. */
  title: string;
  /** What exactly is being reviewed. */
  details: string;
}

/** Says in plain words which changes are being reviewed. */
export function describeSource({
  source,
  commits,
  pullRequest,
}: Pick<ChangeSet, 'source' | 'commits' | 'pullRequest'>): SourceDescription {
  switch (source.kind) {
    case 'uncommitted':
      return {
        title: 'Uncommitted changes',
        details: 'Staged, unstaged, and new files, compared with the last commit.',
      };
    case 'branch': {
      const [head, base] = [shortName(source.head), shortName(source.base)];
      const count = commits.length === 1 ? '1 commit' : `${commits.length} commits`;
      return {
        title: head,
        details: `What ${head} changed since it split from ${base}, in ${count}.`,
      };
    }
    case 'commit': {
      const id = source.sha.slice(0, 7);
      const subject = commits[0]?.message.split('\n')[0] ?? '';
      return { title: `Commit ${id}`, details: `${subject} (${id}). ${comparison(source)}` };
    }
    case 'pullRequest':
      return {
        title: `Pull request #${source.number}`,
        details: `${pullRequest?.title ?? ''} (${source.owner}/${source.repo}#${source.number}, version ${source.head.slice(0, 7)}).`,
      };
  }
}

function comparison({ parent, isMerge }: { parent: string | null; isMerge: boolean }): string {
  if (parent === null) return 'This is the first commit, so everything in it is new.';
  if (!isMerge) return 'Compared with the commit before it.';
  return 'This is a merge commit, so it is compared with its first parent: the branch it was merged into.';
}
