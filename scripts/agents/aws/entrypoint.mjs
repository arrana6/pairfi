import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Node resolves import.meta.url to the release's real path, while argv[1] can
// retain /current/. Compare real files so both direct and symlink launches run.
export function isMainModule(moduleUrl) {
  if (!process.argv[1]) return false;
  return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(process.argv[1]);
}
