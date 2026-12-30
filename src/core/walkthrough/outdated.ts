import { filePath, type ChangeSet, type Step } from './model.ts';

export interface OutdatedResult {
  /** Whether the reviewed changes are different now, even if no step is affected. */
  walkthrough: boolean;
  /** IDs of the steps whose own lines are different now. */
  steps: string[];
}

/**
 * Compares the changes that were reviewed with the current ones. Lines are compared by content and file,
 * so an edit elsewhere that only moves them does not count.
 */
export function findOutdated(
  reviewed: ChangeSet,
  steps: Step[],
  current: ChangeSet,
): OutdatedResult {
  if (reviewed.fingerprint === current.fingerprint) return { walkthrough: false, steps: [] };

  const leftOut = new Set(
    reviewed.files.filter((file) => file.status.state === 'excluded').map(filePath),
  );
  const blocksOf = (changeSet: ChangeSet) =>
    changeSet.files.filter((file) => !leftOut.has(filePath(file))).flatMap((file) => file.blocks);

  // Counted, because identical blocks can occur more than once in a file.
  const remaining = new Map<string, number>();
  for (const { hash } of blocksOf(current)) remaining.set(hash, (remaining.get(hash) ?? 0) + 1);
  const gone = new Set<string>();
  for (const { id, hash } of blocksOf(reviewed)) {
    const count = remaining.get(hash) ?? 0;
    if (count === 0) gone.add(id);
    else remaining.set(hash, count - 1);
  }
  const added = [...remaining.values()].some((count) => count > 0);
  return {
    walkthrough: gone.size > 0 || added,
    steps: steps
      .filter((step) => step.refs.some((ref) => gone.has(ref.blockId)))
      .map(({ id }) => id),
  };
}
