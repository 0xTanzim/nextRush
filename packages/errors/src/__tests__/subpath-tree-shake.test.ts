import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  HTTP_STATUS_MESSAGES,
  NextRushError,
  codeForStatus,
  isNextRushError,
  toErrorEnvelope,
} from '../index';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(PKG_DIR, '../..');

describe('@nextrush/errors cold subpath split and tree-shaking', () => {
  it('exposes cold ./http, ./operator, and ./validation subpaths matching root exports', async () => {
    const [httpMod, operatorMod, validationMod] = await Promise.all([
      import('../http-errors'),
      import('../operator'),
      import('../validation'),
    ]);

    expect(typeof httpMod.BadRequestError).toBe('function');
    expect(typeof httpMod.NetworkAuthRequiredError).toBe('function');
    expect(typeof operatorMod.toOperatorErrorRecord).toBe('function');
    expect(typeof validationMod.ValidationError).toBe('function');

    const badReq = new httpMod.BadRequestError('invalid input');
    expect(isNextRushError(badReq)).toBe(true);
    expect(badReq.status).toBe(400);
    expect(badReq.code).toBe('BAD_REQUEST');

    const record = operatorMod.toOperatorErrorRecord(badReq, {
      stage: 'handler',
      method: 'POST',
      routePattern: '/items',
    });
    expect(record.schema).toBe('nextrush.error.v1');
    expect(record.fingerprint).toMatch(/^[0-9a-f]{8}$/);
  });

  it('tree-shakes cold subclasses, operator helpers, validation, and duplicate code tables when importing core error primitives', async () => {
    const result = await esbuild.build({
      stdin: {
        contents: `
          import { NextRushError, isNextRushError, toErrorEnvelope } from './packages/errors/src/index.ts';
          const err = new NextRushError('boom', { status: 500, code: 'INTERNAL_ERROR' });
          export const out = isNextRushError(err) ? toErrorEnvelope(err, { isProduction: true }) : null;
        `,
        resolveDir: REPO_ROOT,
        loader: 'ts',
      },
      bundle: true,
      minify: true,
      treeShaking: true,
      format: 'esm',
      platform: 'neutral',
      conditions: ['nextrush-source', 'import', 'default'],
      metafile: true,
      write: false,
    });

    const output = result.outputFiles[0]!;
    const outMeta = Object.values(result.metafile.outputs)[0]!;
    const includedFiles = Object.entries(outMeta.inputs)
      .filter(([, info]) => info.bytesInOutput > 0)
      .map(([file]) => file);

    expect(includedFiles.some((f) => f.includes('http-errors.ts'))).toBe(false);
    expect(includedFiles.some((f) => f.includes('validation.ts'))).toBe(false);
    expect(includedFiles.some((f) => f.includes('capability.ts'))).toBe(false);
    expect(includedFiles.some((f) => f.includes('operator.ts'))).toBe(false);
    expect(output.text).not.toContain('Validation failed');
    expect(output.text).not.toContain('fingerprint');
    expect(output.text).not.toContain('IM_A_TEAPOT');
  });

  it('preserves full HTTP_STATUS_MESSAGES (2xx-5xx), ERROR_CODES, and production redaction invariants', () => {
    expect(HTTP_STATUS_MESSAGES[200]).toBe('OK');
    expect(HTTP_STATUS_MESSAGES[204]).toBe('No Content');
    expect(HTTP_STATUS_MESSAGES[308]).toBe('Permanent Redirect');
    expect(HTTP_STATUS_MESSAGES[418]).toBe("I'm a Teapot");
    expect(HTTP_STATUS_MESSAGES[511]).toBe('Network Authentication Required');

    expect(ERROR_CODES[407]).toBe('PROXY_AUTH_REQUIRED');
    expect(ERROR_CODES[418]).toBe('IM_A_TEAPOT');
    expect(ERROR_CODES[511]).toBe('NETWORK_AUTH_REQUIRED');
    expect(codeForStatus(200)).toBe('HTTP_200');
    expect(codeForStatus(429)).toBe('TOO_MANY_REQUESTS');

    const secretErr = new NextRushError('db password leaked', {
      status: 500,
      code: 'DB_FAIL',
      details: { secret: 's3cr3t' },
      fix: 'rotate secret',
      cause: new Error('raw sql error'),
    });
    const prod = toErrorEnvelope(secretErr, { isProduction: true });
    expect(prod.message).toBe('Internal Server Error');
    expect('details' in prod).toBe(false);
    expect('cause' in prod).toBe(false);
    expect('causeChain' in prod).toBe(false);
    expect('fix' in prod).toBe(false);
  });
});
