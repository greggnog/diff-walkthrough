import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Starts Vitest from the folder's real spelling. VS Code can start terminals in "c:\..." on Windows, and
// Vitest then loads itself twice, as "c:" and "C:", and fails before running any test.
process.chdir(realpathSync.native(process.cwd()));
process.argv.splice(2, 0, 'run');
await import(pathToFileURL('node_modules/vitest/vitest.mjs').href);
