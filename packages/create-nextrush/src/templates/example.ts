import type { FileMap, ProjectOptions } from '../types.js';

export const EXAMPLE_CONTRACT = {
  id: 'secure-api' as const,
  supportedStyles: ['functional', 'class-based', 'full'] as const,
  supportedRuntimes: ['node', 'bun', 'deno'] as const,
};

export function exampleSupported(options: ProjectOptions): boolean {
  if (options.example !== 'secure-api') return false;
  return (
    (EXAMPLE_CONTRACT.supportedStyles as readonly string[]).includes(options.style) &&
    (EXAMPLE_CONTRACT.supportedRuntimes as readonly string[]).includes(options.runtime)
  );
}

function generateSecureRoute(): string {
  return `import { createRouter } from 'nextrush';

/** Minimal bearer-token guard for the secure example (demo only — wire real auth in prod). */
function requireToken(ctx: { headers: Headers; status: number; json: (body: unknown) => void; path: string }): boolean {
  const auth = ctx.headers.get('authorization') ?? '';
  if (auth.startsWith('Bearer ')) return true;
  ctx.status = 401;
  ctx.json({
    schema: 'nextrush.error.v1',
    error: 'UnauthorizedError',
    code: 'UNAUTHORIZED',
    message: 'Unauthorized',
    status: 401,
    fix: 'Send an Authorization: Bearer <token> header.',
  });
  return false;
}

export const secureRouter = createRouter();

secureRouter.get('/', (ctx) => {
  if (!requireToken(ctx)) return;
  ctx.json({ ok: true, message: 'Secure endpoint reached.' });
});
`;
}

function generateSecureRouteTest(): string {
  return `import { describe, expect, it } from 'vitest';
import { secureRouter } from '../secure.routes.js';

describe('secureRouter (secure-api example)', () => {
  it('exposes the secure route on the router', () => {
    expect(secureRouter).toBeDefined();
  });
});
`;
}

function secureReadmeSection(): string {
  return `
## Secure API example

This starter includes a governed \`secure-api\` example: a minimal bearer-token guarded
route (\`src/routes/secure.routes.ts\`) and its unit test. Send
\`Authorization: Bearer <token>\` to \`/secure\` to reach it. The example is maintained
with the CLI and verified on the same runtime/style matrix as the base starter.
`;
}

export function generateExampleFiles(options: ProjectOptions): FileMap {
  const files: FileMap = new Map();
  if (!exampleSupported(options)) return files;

  files.set('src/routes/secure.routes.ts', generateSecureRoute());
  files.set('src/routes/__tests__/secure.routes.test.ts', generateSecureRouteTest());

  return files;
}

export function getExampleReadmeSection(options: ProjectOptions): string {
  return exampleSupported(options) ? secureReadmeSection() : '';
}
