import { expect, test } from 'vitest';
import { plainMessage } from '../../src/extension/plain-message.ts';

test('takes links apart, because names from a repository could run commands', () => {
  // The pattern that VS Code uses to find links in notifications.
  const link = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/i;
  const message = 'These files have conflicts: [fix](command:workbench.action.quit)';
  expect(message).toMatch(link);
  expect(plainMessage(message)).not.toMatch(link);
  expect(plainMessage('Run "git fetch" first.')).toBe('Run "git fetch" first.');
});
