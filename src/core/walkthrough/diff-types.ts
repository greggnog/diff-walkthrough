import type { ChangedFile } from './model.ts';

/** Rows to show for one file in a step. `Content` is plain text in the core, and colored pieces in the panel. */
export interface FileDiff<Content = string> {
  path: string;
  oldPath: string | null;
  kind: ChangedFile['kind'];
  rows: DiffViewRow<Content>[];
  /** Whether the step adds or removes lines in this file. */
  adds: boolean;
  removes: boolean;
}

export type DiffViewRow<Content = string> =
  | {
      /** `other` is a line that a different step, or no step, explains. */
      type: 'context' | 'other' | 'added' | 'removed';
      oldLine?: number;
      newLine?: number;
      content: Content;
    }
  | DiffGap;

/** Lines that are not shown. `from` and `to` are positions to ask for, both included. */
export interface DiffGap {
  type: 'gap';
  from: number;
  to: number;
  place: 'start' | 'middle' | 'end';
  /** False when the hidden lines are not known, so they cannot be shown. */
  canShow: boolean;
  /** The function that the next explained line is in, if the function starts in lines that are not shown. */
  within?: string;
}
