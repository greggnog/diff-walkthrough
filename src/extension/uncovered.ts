import { rangeOf } from '../core/walkthrough/check-outline.ts';
import { filePath, type Walkthrough } from '../core/walkthrough/model.ts';
import type { UncoveredView } from './messages.ts';

/** Adds up the changes that no step explains, by file and reason. */
export function summarizeUncovered({ changeSet, uncovered }: Walkthrough): UncoveredView[] {
  const blocks = new Map(
    changeSet.files.flatMap((file) =>
      file.blocks.map((block) => [block.id, { block, path: filePath(file) }] as const),
    ),
  );
  const summary = new Map<string, UncoveredView>();
  const shown = new Set(
    changeSet.files
      // The code of files that were left out is only saved for pull requests.
      .filter(
        ({ status }) => status.state === 'included' || changeSet.source.kind === 'pullRequest',
      )
      .filter(({ blocks: { length } }) => length > 0)
      .map(filePath),
  );
  for (const item of uncovered) {
    const found = 'path' in item ? undefined : blocks.get(item.blockId);
    const path = 'path' in item ? item.path : found?.path;
    if (path === undefined) continue;
    const key = JSON.stringify([path, item.reason]);
    const view = summary.get(key) ?? {
      path,
      reason: item.reason,
      changedLines: 0,
      canShow: shown.has(path),
    };
    if (found && 'blockId' in item) {
      const { from, to } = rangeOf(item, found.block);
      view.changedLines += to - from + 1;
    }
    summary.set(key, view);
  }
  return [...summary.values()];
}
