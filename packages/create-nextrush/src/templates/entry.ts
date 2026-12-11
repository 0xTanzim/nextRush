import type { ProjectOptions } from '../types.js';
import { getServeEntrypointImports, getServerStartLine } from './shared.js';

export function generateServerEntrypoint(options: ProjectOptions): string {
  return [
    ...getServeEntrypointImports(options.runtime),
    "import { app } from './app.js';",
    "import { config } from './config/index.js';",
    '',
    getServerStartLine(),
    '',
  ].join('\n');
}
