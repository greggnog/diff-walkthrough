import { randomUUID } from 'node:crypto';
import type { ToolDefinition, ToolResult } from '../agent/connector.ts';
import { defineTool, describeProblems, ok, refused } from '../agent/lookup-tools.ts';
import type { FileAccess } from '../git/file-access.ts';
import {
  checkOutline,
  describeReference,
  includedBlocks,
  outlineSchema,
  type Outline,
} from './check-outline.ts';
import { checkStep, submittedStepSchema, type SourceCheck } from './check-step.ts';
import {
  filePath,
  FORMAT_VERSION,
  type Background,
  type ChangeSet,
  type CodeReference,
  type Step,
  type Uncovered,
  type Walkthrough,
} from './model.ts';

const MAX_LEFT_OVER_REPLIES = 2;
const MAX_STEP_REJECTIONS = 2;

export interface SessionOptions {
  changeSet: ChangeSet;
  background: Background;
  agent: Walkthrough['agent'];
  files: FileAccess;
  /** Called with a copy of the walkthrough after every change. */
  onUpdate?: ((walkthrough: Walkthrough) => void) | undefined;
}

/** Builds one walkthrough from what the agent submits. Nothing reaches it without passing the checks. */
export class WalkthroughSession {
  readonly tools: ToolDefinition[];
  readonly #options: SessionOptions;
  readonly #walkthrough: Walkthrough;
  readonly #rejections = new Map<string, number>();
  readonly #reasonSources = { found: 0, none: 0, unknownLocation: 0, quoteNotFound: 0 };
  #leftOver: CodeReference[] = [];
  #leftOverReplies = 0;

  constructor(options: SessionOptions) {
    this.#options = options;
    this.#walkthrough = {
      formatVersion: FORMAT_VERSION,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      changeSet: options.changeSet,
      background: options.background,
      agent: options.agent,
      state: 'preparing',
      steps: [],
      uncovered: uncoveredFiles(options.changeSet),
      progress: { visited: [] },
    };
    this.tools = [
      defineTool(
        'submit_outline',
        'Submits the overview and the ordered steps. Call this once, before submit_step.',
        outlineSchema,
        (outline) => this.#submitOutline(outline),
      ),
      {
        name: 'submit_step',
        description:
          'Submits the explanation of one step. Submit several steps in one reply when you can.',
        schema: submittedStepSchema,
        handler: (input) => this.#submitStep(input),
      },
    ];
  }

  get walkthrough(): Walkthrough {
    return structuredClone(this.#walkthrough);
  }

  /** How many steps had a source for their reason, and whether it was found. */
  get reasonSources(): Record<SourceCheck, number> {
    return { ...this.#reasonSources };
  }

  get isFinished(): boolean {
    return this.#walkthrough.state === 'complete' || this.#walkthrough.state === 'incomplete';
  }

  /** Call when the agent starts. */
  start(): void {
    this.#walkthrough.state = 'outlining';
    this.#update();
  }

  /** Call when the agent stops by itself. Steps that it never explained count as failed. */
  end(): void {
    if (this.isFinished) return;
    if (this.#walkthrough.state !== 'explaining') {
      this.stop();
      return;
    }
    this.#walkthrough.steps = this.#walkthrough.steps.map((step) =>
      step.status === 'pending' ? { ...step, status: 'failed' } : step,
    );
    this.#completeIfDone();
    this.#update();
  }

  /** Call when the developer cancels, or when the agent fails. Finished steps stay. */
  stop(): void {
    if (this.isFinished) return;
    this.#walkthrough.state = 'incomplete';
    this.#update();
  }

  #submitOutline(outline: Outline): ToolResult {
    if (this.isFinished) return refused('This walkthrough has ended.');
    if (this.#walkthrough.state === 'explaining') {
      return refused('The outline is already accepted and cannot change. Use submit_step.');
    }
    const { problems, leftOver } = checkOutline(outline, this.#options.changeSet);
    if (problems.length > 0) {
      return refused(
        `The outline was not accepted. Fix these problems and submit it again:\n${list(problems)}`,
      );
    }
    if (leftOver.length > 0 && this.#leftOverReplies < MAX_LEFT_OVER_REPLIES) {
      this.#leftOverReplies++;
      return refused(
        'No step explains these changed lines. Add them to a step, then submit the whole outline again:\n' +
          list(leftOver.map(describeReference)),
      );
    }

    const { purpose, orderReason, steps } = outline;
    this.#leftOver = leftOver;
    this.#walkthrough.overview = { purpose, orderReason };
    this.#walkthrough.steps = steps.map((step) => ({ ...step, status: 'pending' }));
    this.#walkthrough.state = 'explaining';
    this.#update();
    return ok(
      `Outline accepted. Explain these steps with submit_step: ${steps.map((step) => step.id).join(', ')}`,
    );
  }

  async #submitStep(input: unknown): Promise<ToolResult> {
    if (this.isFinished) return refused('This walkthrough has ended.');
    if (this.#walkthrough.state !== 'explaining') {
      return refused('Submit an outline with submit_outline first.');
    }
    const id = submittedStepSchema.pick({ id: true }).safeParse(input).data?.id;
    const step = this.#walkthrough.steps.find((candidate) => candidate.id === id);
    if (!step) return refused(`There is no such step. The steps are: ${this.#stepIds()}`);
    if (step.status !== 'pending') return refused(`Step ${step.id} is already ${step.status}.`);

    const parsed = submittedStepSchema.safeParse(input);
    if (!parsed.success) return this.#reject(step, describeProblems(parsed.error));
    const check = await checkStep(parsed.data, step.refs, this.#options);
    // The developer may have cancelled, or the same step may have been submitted twice at once.
    if (this.isFinished || this.#find(step.id)?.status !== 'pending') {
      return refused(`Step ${step.id} can no longer be changed.`);
    }
    if ('problems' in check) {
      return this.#reject(
        step,
        `Fix these problems and submit the step again:\n${list(check.problems)}`,
      );
    }

    this.#replace({
      id: step.id,
      title: step.title,
      refs: step.refs,
      status: 'ready',
      ...check.content,
    });
    const { sourceCheck } = check;
    this.#reasonSources[sourceCheck]++;
    const note =
      sourceCheck === 'unknownLocation' || sourceCheck === 'quoteNotFound'
        ? ' The quote was not found at its location, so the reason is shown as inferred.'
        : '';
    return ok(`Step ${step.id} accepted.${note}`);
  }

  #reject(step: Step, message: string): ToolResult {
    const count = (this.#rejections.get(step.id) ?? 0) + 1;
    this.#rejections.set(step.id, count);
    if (count < MAX_STEP_REJECTIONS) return refused(`Step ${step.id} was not accepted. ${message}`);
    this.#replace({ id: step.id, title: step.title, refs: step.refs, status: 'failed' });
    return refused(`Step ${step.id} was rejected too many times. Continue with the other steps.`);
  }

  #replace(step: Step): void {
    this.#walkthrough.steps = this.#walkthrough.steps.map((old) =>
      old.id === step.id ? step : old,
    );
    this.#completeIfDone();
    this.#update();
  }

  #completeIfDone(): void {
    const { steps } = this.#walkthrough;
    if (steps.every((step) => step.status !== 'pending')) this.#walkthrough.state = 'complete';
  }

  #update(): void {
    const refsOf = (status: Step['status']) =>
      this.#walkthrough.steps.filter((step) => step.status === status).flatMap((step) => step.refs);
    this.#walkthrough.uncovered = [
      ...uncoveredFiles(this.#options.changeSet),
      ...this.#leftOver.map((ref): Uncovered => ({ ...ref, reason: 'not explained by the agent' })),
      ...refsOf('failed').map((ref): Uncovered => ({ ...ref, reason: 'step failed' })),
      ...this.#stoppedRefs(refsOf('pending')).map((ref): Uncovered => ({
        ...ref,
        reason: 'walkthrough stopped',
      })),
    ];
    this.#options.onUpdate?.(this.walkthrough);
  }

  /** What nobody explained because the walkthrough ended early. Without an outline, that is everything. */
  #stoppedRefs(pending: CodeReference[]): CodeReference[] {
    if (this.#walkthrough.state !== 'incomplete') return [];
    if (this.#walkthrough.overview) return pending;
    return [...includedBlocks(this.#options.changeSet).keys()].map((blockId) => ({ blockId }));
  }

  #find(id: string): Step | undefined {
    return this.#walkthrough.steps.find((step) => step.id === id);
  }

  #stepIds(): string {
    return this.#walkthrough.steps.map((step) => step.id).join(', ');
  }
}

/** Changes that the agent is never asked to explain. */
function uncoveredFiles(changeSet: ChangeSet): Uncovered[] {
  return changeSet.files.flatMap((file): Uncovered[] => {
    const path = filePath(file);
    if (file.status.state === 'excluded') {
      const reason = file.status.reason === 'by developer' ? 'excluded' : file.status.reason;
      if (file.blocks.length === 0) return [{ path, reason }];
      return file.blocks.map((block) => ({ blockId: block.id, reason }));
    }
    // A rename without changed lines is described in the overview's file list instead.
    if (file.blocks.length === 0 && file.kind !== 'renamed')
      return [{ path, reason: 'no changed lines' }];
    return [];
  });
}

const list = (items: string[]): string => items.map((item) => `- ${item}`).join('\n');
