import { z } from 'zod';
import { includedFiles } from '../git/change-set.ts';
import {
  codeReferenceSchema,
  type ChangeBlock,
  type ChangeSet,
  type CodeReference,
} from './model.ts';

const text = z.string().trim().min(1);

export const outlineSchema = z.object({
  purpose: text.describe('What the change does overall'),
  orderReason: text.describe('Why the steps are in this order'),
  steps: z
    .array(
      z.object({
        id: text.describe('A short ID of your choice, such as s1'),
        title: text,
        refs: z
          .array(
            z.object({
              blockId: codeReferenceSchema.shape.blockId.describe('A block ID, such as C1'),
              from: codeReferenceSchema.shape.from.describe('First position in the block'),
              to: codeReferenceSchema.shape.to.describe('Last position in the block'),
            }),
          )
          .min(1)
          .describe(
            'The changed lines that this step explains. Leave out from and to for a whole block.',
          ),
      }),
    )
    .min(1),
});

export type Outline = z.infer<typeof outlineSchema>;

export interface OutlineCheck {
  /** Reasons to reject the outline. Empty if it is valid. */
  problems: string[];
  /** Changed lines that no step uses. */
  leftOver: CodeReference[];
}

export function checkOutline(outline: Outline, changeSet: ChangeSet): OutlineCheck {
  const blocks = includedBlocks(changeSet);
  const problems: string[] = [];
  const stepIds = new Set<string>();
  /** For each block, the step that uses each line. */
  const usedBy = new Map<string, (string | undefined)[]>();

  for (const step of outline.steps) {
    if (stepIds.has(step.id)) problems.push(`Step ID ${step.id} is used more than once.`);
    stepIds.add(step.id);

    for (const ref of step.refs) {
      const block = blocks.get(ref.blockId);
      if (!block) {
        problems.push(`Step ${step.id}: there is no block ${ref.blockId}.`);
        continue;
      }
      const { from, to } = rangeOf(ref, block);
      if (from > to || to > block.lines.length) {
        problems.push(
          `Step ${step.id}: ${describeReference(ref)} is not a valid range. ` +
            `${block.id} has positions 1 to ${block.lines.length}.`,
        );
        continue;
      }
      const users = usedBy.get(block.id) ?? new Array<string | undefined>(block.lines.length);
      usedBy.set(block.id, users);
      const others = new Set(users.slice(from - 1, to).filter((user) => user !== undefined));
      for (const other of others) {
        const users =
          other === step.id ? `twice by step ${other}` : `by steps ${other} and ${step.id}`;
        problems.push(`Lines in ${describeReference(ref)} are used ${users}.`);
      }
      users.fill(step.id, from - 1, to);
    }
  }

  const leftOver = [...blocks.values()].flatMap((block) =>
    unusedRanges(block, usedBy.get(block.id)),
  );
  return { problems, leftOver };
}

function unusedRanges(block: ChangeBlock, users?: (string | undefined)[]): CodeReference[] {
  if (!users) return [{ blockId: block.id }];
  const ranges: { blockId: string; from: number; to: number }[] = [];
  block.lines.forEach((_, index) => {
    if (users[index] !== undefined) return;
    const last = ranges.at(-1);
    if (last?.to === index) last.to = index + 1;
    else ranges.push({ blockId: block.id, from: index + 1, to: index + 1 });
  });
  return ranges;
}

export function includedBlocks(changeSet: ChangeSet): Map<string, ChangeBlock> {
  const blocks = includedFiles(changeSet).flatMap((file) => file.blocks);
  return new Map(blocks.map((block) => [block.id, block]));
}

export function rangeOf(ref: CodeReference, block: ChangeBlock): { from: number; to: number } {
  return { from: ref.from ?? 1, to: ref.to ?? block.lines.length };
}

/** For example `C4`, or `C4 positions 2-5`. */
export function describeReference({ blockId, from, to }: CodeReference): string {
  if (from === undefined && to === undefined) return blockId;
  return `${blockId} positions ${from ?? 1}-${to ?? 'end'}`;
}
