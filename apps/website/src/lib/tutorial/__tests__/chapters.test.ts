import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild-wasm';
import { executeSandboxApp, type SandboxAppLike, type ToFetchHandlerFn } from '../../sandbox/runner';
import { TUTORIAL_CHAPTERS } from '../chapters';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SANDBOX_DIR = path.resolve(HERE, '../../../../public/sandbox');

const MODULE_MAP: Readonly<Record<string, string>> = {
  nextrush: path.join(SANDBOX_DIR, 'nextrush.mjs'),
  'nextrush/class': path.join(SANDBOX_DIR, 'nextrush-class.mjs'),
  'nextrush/fetch': path.join(SANDBOX_DIR, 'nextrush-fetch.mjs'),
  '@nextrush/cors': path.join(SANDBOX_DIR, 'nextrush-cors.mjs'),
  '@nextrush/helmet': path.join(SANDBOX_DIR, 'nextrush-helmet.mjs'),
  '@nextrush/health': path.join(SANDBOX_DIR, 'nextrush-health.mjs'),
  '@nextrush/request-id': path.join(SANDBOX_DIR, 'nextrush-request-id.mjs'),
  '@nextrush/rate-limit': path.join(SANDBOX_DIR, 'nextrush-rate-limit.mjs'),
  '@nextrush/errors': path.join(SANDBOX_DIR, 'nextrush-errors.mjs'),
};

function rewriteImportsForNode(code: string): string {
  return code.replace(
    /((?:import|export)\s+(?:[\s\S]*?\s+from\s+)?)(['"])([^'"]+)\2/g,
    (full, prefix: string, quote: string, spec: string) => {
      const resolved = MODULE_MAP[spec];
      return resolved ? `${prefix}${quote}file://${resolved}${quote}` : full;
    },
  );
}

async function runChapterCode(code: string, request: (typeof TUTORIAL_CHAPTERS)[number]['request']) {
  const transformed = await esbuild.transform(code, {
    loader: 'ts',
    format: 'esm',
    target: 'es2022',
    tsconfigRaw: {
      compilerOptions: {
        experimentalDecorators: true,
        useDefineForClassFields: false,
      },
    },
  });
  const rewritten = rewriteImportsForNode(transformed.code);
  const dataUrl = `data:text/javascript;base64,${Buffer.from(rewritten, 'utf8').toString('base64')}`;
  const mod = (await import(dataUrl)) as { default: SandboxAppLike };
  const fetchMod = (await import(path.join(SANDBOX_DIR, 'nextrush-fetch.mjs'))) as {
    toFetchHandler: ToFetchHandlerFn;
  };
  return executeSandboxApp({
    app: mod.default,
    toFetchHandler: fetchMod.toFetchHandler,
    request,
    production: false,
  });
}

describe('tutorial chapters (real sandbox bundle execution)', () => {
  before(async () => {
    await import(path.join(SANDBOX_DIR, 'nextrush-compiler.mjs'));
    const manifestRaw = readFileSync(path.join(SANDBOX_DIR, 'manifest.json'), 'utf8');
    assert.ok(manifestRaw.length > 50);
  });

  for (const chapter of TUTORIAL_CHAPTERS) {
    it(`chapter ${chapter.number} (${chapter.slug}): starter fails >=1 check and solution passes ALL`, async () => {
      const starterResult = await runChapterCode(chapter.starterCode, chapter.request);
      const starterPassed = chapter.checkpoints.filter((cp) => cp.check(starterResult)).length;
      assert.ok(
        starterPassed < chapter.checkpoints.length,
        `${chapter.slug} starter already passed all ${chapter.checkpoints.length} checkpoints`,
      );

      const solutionResult = await runChapterCode(chapter.solutionCode, chapter.request);
      for (const cp of chapter.checkpoints) {
        assert.equal(
          cp.check(solutionResult),
          true,
          `${chapter.slug} solution failed checkpoint "${cp.id}" (status=${solutionResult.status}, body=${solutionResult.body})`,
        );
      }
    });
  }
});
