import { register, registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadSync, resolveSync } from './swc-hooks.mjs';

if (typeof registerHooks === 'function') {
  registerHooks({ resolve: resolveSync, load: loadSync });
} else {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);

  // oxlint-disable-next-line typescript/no-deprecated
  register(pathToFileURL(join(__dirname, 'swc-hooks.mjs')).href);
}
