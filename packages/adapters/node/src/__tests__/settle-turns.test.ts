import { readFileSync } from 'node:fs';
import { SETTLE_TURNS } from '@nextrush/runtime';
import { describe, expect, it } from 'vitest';

const adapterSource = readFileSync(new URL('../adapter.ts', import.meta.url), 'utf8');
const contextSource = readFileSync(new URL('../context.ts', import.meta.url), 'utf8');

describe('Node adapter settle turns', () => {
  it('uses the runtime export instead of a local copy', () => {
    expect(SETTLE_TURNS).toBe(12);
    expect(adapterSource).not.toMatch(/const SETTLE_TURNS\s*=\s*\d/);
    expect(adapterSource).toMatch(/SETTLE_TURNS/);
  });

  it('uses flag-packed zero-NodeSettleState per-handler createNodeSettler with RAW_CLOSE_TARGET_KEY', () => {
    expect(adapterSource).not.toMatch(/interface NodeSettleState/);
    expect(adapterSource).toMatch(/createNodeSettler/);
    expect(adapterSource).toMatch(/RAW_CLOSE_TARGET_KEY/);
    expect(contextSource).toMatch(/NODE_RES_SETTLE_DONE/);
    expect(contextSource).toMatch(/_settleDeadlineId/);
  });
});
