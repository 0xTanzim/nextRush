import { describe, expect, it } from 'vitest';
import { createTelemetry } from '../index';

describe('telemetry prefixed route cardinality and prefix validation', () => {
  it('caps prefixed route allocations so unbounded dynamic prefixes overflow without starving direct routes', async () => {
    const tel = createTelemetry({
      serviceName: 'prefix-cap-test',
      maxRoutes: 16,
      sampling: { ratio: 0 },
    });
    const obs = tel.observer;
    const prefixSym = Symbol.for('nextrush.routePrefix');

    for (let i = 0; i < 40; i++) {
      const ctx = {
        state: { [prefixSym]: `/tenant-${String(i)}` },
        headers: {},
        params: {},
        get: () => undefined,
      } as never;
      const tok = obs.onRequestStart(ctx, 1_000_000);
      obs.onRouteMatched?.(tok, 2, '/items', 0);
      obs.onRequestEnd(tok, 200, 0, 5, false);
    }

    const directCtx = { state: {}, headers: {}, params: {}, get: () => undefined } as never;
    const directTok = obs.onRequestStart(directCtx, 1_000_000);
    obs.onRouteMatched?.(directTok, 3, '/health', 0);
    obs.onRequestEnd(directTok, 200, 0, 5, false);

    const snap = tel.snapshot();
    const patterns = snap.routes.map((r) => r.routePattern);
    const tenantPatterns = patterns.filter((p) => p.startsWith('/tenant-'));

    expect(tenantPatterns.length).toBeLessThanOrEqual(7);
    expect(patterns).toContain('DYNAMIC_OVERFLOW');
    expect(patterns).toContain('/health');

    await tel.shutdown();
  });

  it('ignores malformed or control-character route prefixes from ctx.state', async () => {
    const tel = createTelemetry({
      serviceName: 'prefix-sanitize-test',
      maxRoutes: 16,
      sampling: { ratio: 0 },
    });
    const obs = tel.observer;
    const prefixSym = Symbol.for('nextrush.routePrefix');

    for (const badPrefix of [
      'no-leading-slash',
      '/bad\nline',
      '/bad prefix',
      `/${'a'.repeat(300)}`,
    ]) {
      const ctx = {
        state: { [prefixSym]: badPrefix },
        headers: {},
        params: {},
        get: () => undefined,
      } as never;
      const tok = obs.onRequestStart(ctx, 1_000_000);
      obs.onRouteMatched?.(tok, 2, '/ok', 0);
      obs.onRequestEnd(tok, 200, 0, 5, false);
    }

    const snap = tel.snapshot();
    const patterns = snap.routes.map((r) => r.routePattern);
    expect(patterns).toEqual(['/ok']);

    await tel.shutdown();
  });
});
