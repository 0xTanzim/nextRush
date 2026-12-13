import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHarness } from '../harness.mjs';

function makeHarness() {
  return createHarness({
    here: new URL('.', import.meta.url).pathname,
    repoRoot: new URL('../../../../..', import.meta.url).pathname,
    rt: 'bun',
    budgets: {},
    prev: {},
    argv: [],
  });
}

describe('dev-check harness gate', () => {
  it('fails non-finite measurements against max rules instead of passing silently', () => {
    const ctx = makeHarness();
    ctx.gate('cold.n1000.vs_hono', Number.NaN, { max: 0.95, runtimes: ['bun'] });
    assert.deepEqual(ctx.failures, ['cold.n1000.vs_hono']);
  });

  it('fails null measurements against min rules', () => {
    const ctx = makeHarness();
    ctx.gate('some.ratio', null, { min: 1, runtimes: ['bun'] });
    assert.deepEqual(ctx.failures, ['some.ratio']);
  });

  it('passes finite measurements within max', () => {
    const ctx = makeHarness();
    ctx.gate('cold.n1000.vs_hono', 0.9, { max: 0.95, runtimes: ['bun'] });
    assert.deepEqual(ctx.failures, []);
  });
});
