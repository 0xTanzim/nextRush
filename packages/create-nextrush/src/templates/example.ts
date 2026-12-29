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
function requireToken(ctx: { get: (name: string) => string | undefined; status: number; json: (body: unknown) => void; path: string }): boolean {
  const auth = ctx.get('authorization') ?? '';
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
import { createApp } from 'nextrush';
import { toFetchHandler } from 'nextrush/fetch';
import { secureRouter } from '../secure.routes.js';

describe('secureRouter (secure-api example)', () => {
  it('returns 401 without a bearer token and 200 with one', async () => {
    const app = createApp();
    app.route('/secure', secureRouter);
    await app.ready();
    const fetch = toFetchHandler(app);
    try {
      const unauthorized = await fetch(new Request('http://localhost/secure'));
      expect(unauthorized.status).toBe(401);
      expect(await unauthorized.json()).toMatchObject({
        schema: 'nextrush.error.v1',
        code: 'UNAUTHORIZED',
        status: 401,
      });

      const authorized = await fetch(
        new Request('http://localhost/secure', {
          headers: { authorization: 'Bearer demo-token' },
        })
      );
      expect(authorized.status).toBe(200);
      expect(await authorized.json()).toEqual({
        ok: true,
        message: 'Secure endpoint reached.',
      });
    } finally {
      await app.close();
    }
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
