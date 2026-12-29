import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context, Middleware, Next } from '@nextrush/types';
import esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';
import { composePipeline, MULTIPLE_NEXT_MESSAGE } from '../index.js';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(PKG_DIR, '../..');

function makeCtx(): Context {
  let currentNext: Next | undefined;
  return {
    method: 'GET',
    path: '/test',
    status: 200,
    responded: false,
    params: {},
    setNext(fn: Next) {
      currentNext = fn;
    },
    next() {
      return currentNext ? currentNext() : Promise.resolve();
    },
  } as unknown as Context;
}

describe('@nextrush/stage/policy subpath and middleware cursor consolidation', () => {
  it('exports verifyRouteSecurityPolicy from the dedicated ./policy module', async () => {
    const policyMod = await import('../policy.js');
    expect(typeof policyMod.verifyRouteSecurityPolicy).toBe('function');

    expect(
      policyMod.verifyRouteSecurityPolicy({
        policy: 'authorized',
        capabilities: new Set(['authn']),
        isMutation: true,
      })
    ).toEqual({ ok: false, violations: ['missing-authz'] });

    expect(
      policyMod.verifyRouteSecurityPolicy({
        policy: 'webhook-hmac',
        capabilities: new Set(['webhook-hmac']),
        isMutation: true,
      })
    ).toEqual({ ok: true, violations: [] });
  });

  it('excludes verifyRouteSecurityPolicy and hand-unrolled 2/3/4 runners from a plain composePipeline bundle', async () => {
    const result = await esbuild.build({
      stdin: {
        contents: `
          import { composePipeline } from './packages/stage/src/index.ts';
          export const run = composePipeline([
            async (_c, next) => next(),
            async (_c, next) => next(),
            async (_c, next) => next(),
          ], false, true);
        `,
        resolveDir: REPO_ROOT,
        loader: 'ts',
      },
      bundle: true,
      minify: false,
      treeShaking: true,
      format: 'esm',
      platform: 'neutral',
      conditions: ['nextrush-source', 'import', 'default'],
      metafile: true,
      write: false,
    });

    const text = result.outputFiles[0]!.text;
    const outMeta = Object.values(result.metafile.outputs)[0]!;
    const includedFiles = Object.entries(outMeta.inputs)
      .filter(([, info]) => info.bytesInOutput > 0)
      .map(([file]) => file);

    expect(includedFiles.some((f) => f.includes('policy.ts'))).toBe(false);
    expect(text).not.toContain('missing-webhook-hmac');
    expect(text).not.toContain('composedTwo');
    expect(text).not.toContain('composedThree');
    expect(text).not.toContain('composedFour');
  });

  it('spends captured next() synchronously when entry throws across 1..5 middleware stacks', async () => {
    for (const len of [1, 2, 3, 4, 5]) {
      for (const terminalLast of [false, true]) {
        let capturedNext: Next | undefined;
        let tailRuns = 0;

        const first: Middleware = (_ctx, next) => {
          capturedNext = next;
          throw new Error(`entry-boom-${String(len)}`);
        };
        const tail: Middleware[] = Array.from({ length: len - 1 }, () => {
          return async (_ctx: Context, next?: Next) => {
            tailRuns += 1;
            if (next) await next();
          };
        });

        const pipeline = composePipeline([first, ...tail], false, terminalLast);
        const ctx = makeCtx();
        const entryPromise = pipeline(ctx);

        if (len === 1 && terminalLast) {
          expect(capturedNext).toBeUndefined();
          await expect(entryPromise).rejects.toThrow(`entry-boom-${String(len)}`);
        } else {
          expect(capturedNext).toBeDefined();
          const lateNext = capturedNext!();
          await expect(entryPromise).rejects.toThrow(`entry-boom-${String(len)}`);
          await expect(lateNext).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
          expect(tailRuns).toBe(0);
        }
      }
    }
  });
});
