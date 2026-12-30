import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

const text = z.string().optional().catch(undefined);

/** Commands that Claude Code runs to get or renew a sign-in. */
const helpersSchema = z.object({
  apiKeyHelper: text,
  proxyAuthHelper: text,
  customHeadersHelper: text,
  awsAuthRefresh: text,
  awsCredentialExport: text,
  gcpAuthRefresh: text,
});

const envSchema = z.object({ env: z.record(z.string(), z.unknown()).catch({}) });

export interface SignInSettings {
  helpers: Partial<Record<keyof z.infer<typeof helpersSchema>, string>>;
  /** Can contain secrets, so it must never be logged or passed as an argument. */
  env: Record<string, string>;
}

/**
 * Reads how the developer signs in to Claude Code from their own settings file, for example through a cloud provider.
 * Everything else in it is left out, such as hooks and plugins, because it could change what the agent can do. Settings
 * in a repository are never read, because the changes under review could contain them.
 */
export async function readSignInSettings(
  folder = process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'),
): Promise<SignInSettings> {
  const settings = await readFile(join(folder, 'settings.json'), 'utf8')
    .then((content): unknown => JSON.parse(content.replace(/^\uFEFF/, '')))
    // Claude Code also continues without a file that is missing or broken.
    .catch(() => undefined);
  return {
    helpers: onlyText(helpersSchema.safeParse(settings).data),
    env: onlyText(envSchema.safeParse(settings).data?.env),
  };
}

function onlyText(values: Record<string, unknown> = {}): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}
