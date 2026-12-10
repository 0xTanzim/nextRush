import type { ProjectOptions } from '../types.js';
import { getRunCommand } from '../utils.js';

export function generateAgentsMd(options: ProjectOptions): string {
  const pmRun = getRunCommand(options.packageManager);
  const invoke = (script: string): string => `${pmRun} ${script}`;
  const shorthand = (script: string): string => (pmRun === 'npm run' ? `npm ${script}` : invoke(script));

  return `# AGENTS.md

Guidance for AI coding agents working in \`${options.name}\`, a NextRush app.
Every command below runs through package scripts; no global \`nextrush\` install is needed.

## Layout

- \`src/app.ts\`: application graph (routes, middleware). No server start or env loading; import it from tests.
- \`src/index.ts\`: server entry. Loads \`.env\` and calls \`serve(app, ...)\`. Keep routes out of it.
- \`src/config/index.ts\`: the only module that reads environment variables.

## Commands

- Dev server: \`${invoke('dev')}\`
- Build: \`${invoke('build')}\`
- Production start: \`${shorthand('start')}\`
- Tests: \`${shorthand('test')}\`

## Conventions

- Add routes and middleware in \`src/app.ts\` or feature modules, never in \`src/index.ts\`.
- Read configuration through \`src/config/index.ts\`, not \`process.env\` or \`Deno.env\` elsewhere.
- Throw framework HTTP errors (\`NotFoundError\`, \`BadRequestError\`) instead of hand-building error responses.
- Keep business logic free of HTTP objects so it can be unit-tested without a server.

## Verify a change

1. \`${invoke('build')}\` must succeed (type-checks the project).
2. \`${shorthand('test')}\` must pass.
3. Start with \`${invoke('dev')}\` and smoke-test the configured \`PORT\` (default \`8080\`).
`;
}
