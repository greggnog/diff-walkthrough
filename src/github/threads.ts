/** Comments that someone already posted on a pull request. Described in data-model.md as ExistingThread. */
export interface ExistingThread {
  path: string;
  /** Left out for a whole file, and when the lines are not in the version being reviewed. */
  location?: { side: 'before' | 'after'; startLine: number; line: number };
  isResolved: boolean;
  /** Whether GitHub says that the code has changed since. */
  isOutdated: boolean;
  comments: ExistingComment[];
  /** How many more comments there are on GitHub. */
  missingComments: number;
}

export interface ExistingComment {
  /** Empty if the account was deleted. */
  author: string;
  /** In ISO format. */
  time: string;
  text: string;
  /** Written by the developer in the browser, and not submitted yet. */
  isPending: boolean;
}

export interface ExistingThreads {
  threads: ExistingThread[];
  /** False if there are more than are read. */
  isComplete: boolean;
}
