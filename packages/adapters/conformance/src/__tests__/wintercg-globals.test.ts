import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..', '..', '..');

export const WINTERCG_ALLOWED_GLOBALS = [
  'Request',
  'Response',
  'URL',
  'URLSearchParams',
  'fetch',
  'Headers',
  'AbortController',
  'AbortSignal',
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  'TextEncoder',
  'TextDecoder',
  'crypto',
  'structuredClone',
  'setTimeout',
  'clearTimeout',
  'queueMicrotask',
  'globalThis',
] as const;

const FORBIDDEN_NODE_GLOBALS = ['process', 'Buffer', '__dirname', '__filename'] as const;

const REQUEST_PATH_FILES = [
  'packages/core/src/application.ts',
  'packages/stage/src/middleware.ts',
  'packages/stage/src/middleware-fastpaths.ts',
  'packages/stage/src/stage-executor.ts',
  'packages/stage/src/settle.ts',
  'packages/stage-meta/src/tagging.ts',
  'packages/stage-meta/src/auth-policy.ts',
  'packages/stage-meta/src/define-middleware.ts',
  'packages/http-codec/src/http.ts',
  'packages/http-codec/src/net.ts',
  'packages/http-codec/src/encoding.ts',
  'packages/http-codec/src/text.ts',
  'packages/http-codec/src/time.ts',
  'packages/http-codec/src/thenable.ts',
  'packages/http-codec/src/metadata.ts',
  'packages/schema/src/index.ts',
  'packages/core/src/error-handler.ts',
  'packages/core/src/route-mount.ts',
  'packages/core/src/errors.ts',
  'packages/router/src/router.ts',
  'packages/router/src/dispatch.ts',
  'packages/router/src/compiled-trie.ts',
  'packages/router/src/composition.ts',
  'packages/router/src/registration.ts',
  'packages/router/src/redirect.ts',
  'packages/router/src/group-router.ts',
  'packages/runtime/src/body-transport.ts',
  'packages/runtime/src/web-body-transport.ts',
  'packages/runtime/src/response-state.ts',
  'packages/runtime/src/web-response.ts',
  'packages/runtime/src/settle-dispatch.ts',
  'packages/runtime/src/request-signal.ts',
  'packages/runtime/src/headers.ts',
  'packages/runtime/src/query.ts',
  'packages/runtime/src/server-error.ts',
  'packages/errors/src/base.ts',
  'packages/errors/src/http-errors.ts',
  'packages/errors/src/factory.ts',
  'packages/errors/src/middleware.ts',
  'packages/errors/src/validation.ts',
  'packages/stream/src/writers.ts',
  'packages/stream/src/run.ts',
  'packages/stream/src/stream-controller.ts',
  'packages/stream/src/sse-format.ts',
];

function usesForbiddenGlobal(source: string, name: string): boolean {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  const withoutStrings = withoutComments
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''");
  const identifierPattern = new RegExp(`(?<![.\\w])${name}(?![\\w])`, 'g');
  return identifierPattern.test(withoutStrings);
}

describe('WinterCG allowed-globals assertion', () => {
  it('enumerates the WinterCG core global surface without duplicates', () => {
    for (const core of ['Request', 'Response', 'Headers', 'URL', 'fetch', 'TextEncoder', 'AbortSignal']) {
      expect(WINTERCG_ALLOWED_GLOBALS).toContain(core);
    }
    expect(new Set(WINTERCG_ALLOWED_GLOBALS).size).toBe(WINTERCG_ALLOWED_GLOBALS.length);
  });

  it('request-path source references no forbidden Node-only global', () => {
    const violations: string[] = [];

    for (const relativePath of REQUEST_PATH_FILES) {
      const source = readFileSync(join(repoRoot, relativePath), 'utf8');
      for (const forbidden of FORBIDDEN_NODE_GLOBALS) {
        if (usesForbiddenGlobal(source, forbidden)) {
          violations.push(`${relativePath}: uses forbidden global '${forbidden}'`);
        }
      }
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });
});
