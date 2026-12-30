import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ClaudeCodeConnector } from '../src/agents/claude-code/connector.ts';
import type { AgentConnector } from '../src/core/agent/connector.ts';
import { createWalkthrough, measure } from '../src/core/agent/create-walkthrough.ts';
import { buildMaterial } from '../src/core/agent/instructions.ts';
import { WalkthroughError } from '../src/core/errors.ts';
import { readUncommitted } from '../src/core/git/change-set.ts';
import { createGit } from '../src/core/git/run-git.ts';
import { filePath, type Walkthrough } from '../src/core/walkthrough/model.ts';

// The live trial in research.md (R12). It uses your Claude quota, so it only sends anything with --send.
const { values } = parseArgs({
  options: {
    repo: { type: 'string', default: '.' },
    note: { type: 'string' },
    send: { type: 'boolean', default: false },
  },
});

/** Counts what the agent submits and what the checks refuse, without changing either. */
function countCalls(
  connector: AgentConnector,
  calls: string[],
  refusals: string[],
): AgentConnector {
  return {
    kind: connector.kind,
    discover: () => connector.discover(),
    run: (request, signal) =>
      connector.run(
        {
          ...request,
          tools: request.tools.map((tool) => ({
            ...tool,
            handler: async (input, toolSignal) => {
              const result = await tool.handler(input, toolSignal);
              calls.push(tool.name);
              if (result.isError) refusals.push(`${tool.name}: ${result.text}`);
              return result;
            },
          })),
        },
        signal,
      ),
  };
}

function print(walkthrough: Walkthrough): void {
  const { overview, steps, uncovered, changeSet, state } = walkthrough;
  console.log(`\n=== ${state} ===\n${overview?.purpose}\nOrder: ${overview?.orderReason}`);
  const paths = new Map(
    changeSet.files.flatMap((file) => file.blocks.map((block) => [block.id, filePath(file)])),
  );
  for (const step of steps) {
    const refs = step.refs.map(({ blockId, from, to }) => {
      const range = from === undefined && to === undefined ? '' : `:${from ?? 1}-${to ?? 'end'}`;
      return `${blockId}${range} ${paths.get(blockId)}`;
    });
    console.log(`\n## ${step.title} [${step.status}]\n   ${refs.join('; ')}`);
    if (step.status !== 'ready') continue;
    console.log(`   Before: ${step.before ?? '(no previous behavior)'}\n   Now:    ${step.after}`);
    const { source } = step.why;
    const from = source.kind === 'inferred' ? 'inferred' : `${source.kind} ${source.location}`;
    console.log(`   Why:    ${step.why.text} (${from})`);
    for (const item of step.doubleCheck) console.log(`   Check:  ${item}`);
    if (step.complexity) console.log(`   Complexity:   ${step.complexity}`);
    if (step.architecture) console.log(`   Architecture: ${step.architecture}`);
  }
  console.log(`\nNot covered: ${uncovered.length === 0 ? 'nothing' : ''}`);
  for (const item of uncovered) {
    console.log(
      'path' in item ? `- ${item.path}` : `- ${item.blockId} ${paths.get(item.blockId)}`,
      `(${item.reason})`,
    );
  }
}

async function main(): Promise<void> {
  const folder = resolve(values.repo);
  const repoRoot = (await createGit(folder)(['rev-parse', '--show-toplevel']))
    .toString('utf8')
    .trim();
  const git = createGit(repoRoot);
  const review = await readUncommitted({ git, repoRoot });
  const background = { prompts: [], ...(values.note !== undefined && { note: values.note }) };

  const connector = new ClaudeCodeConnector();
  const [agent] = await connector.discover();
  if (!agent) throw new Error('No agent was found');
  const size = measure(review, buildMaterial(review, background), agent);
  console.log(`Repository: ${repoRoot}`);
  for (const file of review.changeSet.files) {
    const reason = file.status.state === 'excluded' ? ` (left out: ${file.status.reason})` : '';
    console.log(`- ${filePath(file)}, ${file.kind}${reason}`);
  }
  console.log(`Changed lines: ${size.changedLines}`);
  console.log(`Estimated tokens: ${size.estimatedTokens} of ${size.tokenLimit}`);
  console.log(`Agent: ${agent.label}${agent.unavailable ? ` (${agent.unavailable.message})` : ''}`);
  if (!values.send) {
    console.log('Nothing was sent. Add --send to create the walkthrough with your Claude quota.');
    return;
  }

  const calls: string[] = [];
  const refusals: string[] = [];
  const cancel = new AbortController();
  process.once('SIGINT', () => cancel.abort());
  const started = performance.now();
  const seconds = () => ((performance.now() - started) / 1000).toFixed(1);
  const times = { outline: '', firstStep: '' };

  const { walkthrough, usage, error } = await createWalkthrough({
    git,
    review,
    background,
    connector: countCalls(connector, calls, refusals),
    agent,
    signal: cancel.signal,
    onUpdate: ({ state, steps }) => {
      if (state === 'explaining' && !times.outline) times.outline = seconds();
      const ready = steps.filter((step) => step.status === 'ready').length;
      if (ready > 0 && !times.firstStep) times.firstStep = seconds();
      console.log(`${seconds()} s: ${state}, ${ready} of ${steps.length} steps ready`);
    },
  });
  const total = seconds();

  print(walkthrough);
  console.log('\n=== Measurements ===');
  console.log({
    changedLines: size.changedLines,
    ...times,
    total,
    estimatedTokens: size.estimatedTokens,
    ...usage,
  });
  console.log(
    'Tool calls:',
    Object.fromEntries(
      [...new Set(calls)].map((name) => [name, calls.filter((call) => call === name).length]),
    ),
  );
  console.log(`Refused: ${refusals.length}`);
  for (const refusal of refusals) console.log(`- ${refusal}`);
  if (error) throw error;
}

try {
  await main();
} catch (error) {
  if (!(error instanceof WalkthroughError)) throw error;
  console.error(`${error.message} ${error.whatToDo}`);
  process.exitCode = 1;
}
