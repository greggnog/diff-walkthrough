import { z } from 'zod';
import type { FileAccess } from '../git/file-access.ts';
import type { Lookup, ToolDefinition, ToolResult } from './connector.ts';

const MAX_LINES = 400;
const MAX_MATCHES = 50;
const MAX_LINE_LENGTH = 1000;

export const ok = (text: string): ToolResult => ({ text, isError: false });
export const refused = (text: string): ToolResult => ({ text, isError: true });

/** Creates a tool that checks its input first, and explains any problem to the agent. */
export function defineTool<Schema extends z.ZodObject>(
  name: string,
  description: string,
  schema: Schema,
  handler: (input: z.infer<Schema>, signal?: AbortSignal) => ToolResult | Promise<ToolResult>,
): ToolDefinition {
  return {
    name,
    description,
    schema,
    handler: async (input, signal) => {
      const parsed = schema.safeParse(input);
      return parsed.success
        ? handler(parsed.data, signal)
        : refused(describeProblems(parsed.error));
    },
  };
}

export function describeProblems(error: z.ZodError): string {
  const problems = error.issues.map(
    (issue) => `- ${issue.path.join('.') || 'input'}: ${issue.message}`,
  );
  return `Fix these problems and try again:\n${problems.join('\n')}`;
}

const readFileSchema = z.object({
  path: z.string().describe('Path from the repository root'),
  version: z.enum(['before', 'after']).describe('Before or after the change'),
  startLine: z.int().positive().optional(),
  endLine: z.int().positive().optional().describe(`At most ${MAX_LINES} lines per call`),
});

const searchSchema = z.object({
  text: z.string().min(1).describe('Exact text to find on one line. Not a pattern.'),
  pathPrefix: z.string().optional().describe('Search only in this folder'),
});

export function createLookupTools(
  files: FileAccess,
  onLookup?: (lookup: Lookup) => void,
): ToolDefinition[] {
  return [
    defineTool(
      'read_file',
      'Reads a file in the repository, before or after the change. Returns numbered lines.',
      readFileSchema,
      async ({ path, version, startLine = 1, endLine }, signal) => {
        const lines = await files.readLines(path, version, signal);
        if (!lines) return refused(`${path} is not available.`);
        onLookup?.({ kind: 'file', path });
        if (lines.length === 0) return ok('The file is empty.');
        if (startLine > lines.length) return refused(`The file has only ${lines.length} lines.`);
        const requested = Math.min(endLine ?? lines.length, lines.length);
        if (requested < startLine) return refused('endLine is before startLine.');

        const last = Math.min(requested, startLine + MAX_LINES - 1);
        const numbered = lines
          .slice(startLine - 1, last)
          .map((line, index) => `${startLine + index}: ${shorten(line)}`);
        if (last < requested) {
          numbered.push(
            `(Lines ${last + 1} to ${lines.length} are not shown. Ask for them if needed.)`,
          );
        }
        return ok(numbered.join('\n'));
      },
    ),
    defineTool(
      'search_code',
      `Finds exact text in the repository after the change. Returns up to ${MAX_MATCHES} matches.`,
      searchSchema,
      async ({ text, pathPrefix = '' }, signal) => {
        if (/[\r\n\0]/.test(text)) return refused('Search for text on a single line.');
        const { matches, more } = await files.search(text, pathPrefix, MAX_MATCHES, signal);
        onLookup?.({ kind: 'search' });
        if (matches.length === 0) return ok('No matches.');
        const lines = matches.map((match) => `${match.path}:${match.line}: ${shorten(match.text)}`);
        if (more) lines.push(`(Only the first ${MAX_MATCHES} matches are shown.)`);
        return ok(lines.join('\n'));
      },
    ),
  ];
}

function shorten(line: string): string {
  return line.length <= MAX_LINE_LENGTH
    ? line
    : `${line.slice(0, MAX_LINE_LENGTH)} (line cut, ${line.length} characters in total)`;
}
