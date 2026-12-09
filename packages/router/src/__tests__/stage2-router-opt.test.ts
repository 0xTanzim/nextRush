import { describe, expect, it, vi } from 'vitest';
import { RESOLVED_PROMISE, TELEMETRY_CONTEXT_KEY, type Context } from '@nextrush/types';
import { Router } from '../router';
import { buildDodTable, DOD_FALLBACK } from '../dod-table';
import { notifyRouteMatched } from '../route-id';
import type { HandlerEntry } from '../segment-trie';

function makeCtx(path: string, telActive?: boolean): Context & { hit?: string } {
  const ctx: Record<string, unknown> = {
    method: 'GET',
    path,
    status: 200,
    responded: false,
    params: {},
    json() {
      ctx.responded = true;
    },
  };
  if (telActive !== undefined) ctx._telActive = telActive;
  return ctx as unknown as Context & { hit?: string };
}

describe('@nextrush/router Stage 2 optimization contracts', () => {
  it('shards >16 common-prefix DOD buckets without falling back to trie', async () => {
    const router = new Router();
    for (let i = 0; i < 80; i++) {
      router.get(`/api/v1/items${i}/:id`, (ctx) => {
        (ctx as unknown as { hit: string }).hit = `item${i}:${ctx.params.id}`;
      });
    }
    router.get('/api/v1/:org/settings', (ctx) => {
      (ctx as unknown as { hit: string }).hit = `org:${ctx.params.org}`;
    });
    router.get('/api/v1/items0/special', (ctx) => {
      (ctx as unknown as { hit: string }).hit = 'special';
    });

    const state = (router as unknown as { state: { root: Parameters<typeof buildDodTable>[0] } }).state;
    const dod = buildDodTable(state.root);
    const bucket = dod[3][0]?.[4];
    expect(bucket).toBeDefined();
    expect(bucket?.[3]?.get('api')).toBeDefined();
    expect(bucket?.[3]?.get('api')?.[1]).toBeInstanceOf(Map);

    const mw = router.routes();
    const next = () => RESOLVED_PROMISE;

    for (const idx of [0, 17, 42, 79]) {
      const ctx = makeCtx(`/api/v1/items${idx}/abc-${idx}`);
      await mw(ctx, next);
      expect(ctx.hit).toBe(`item${idx}:abc-${idx}`);
    }

    const orgCtx = makeCtx('/api/v1/acme/settings');
    await mw(orgCtx, next);
    expect(orgCtx.hit).toBe('org:acme');

    const specialCtx = makeCtx('/api/v1/items0/special');
    await mw(specialCtx, next);
    expect(specialCtx.hit).toBe('special');

    const missCtx = makeCtx('/api/v1/unknown/nope');
    await mw(missCtx, next);
    expect(missCtx.hit).toBeUndefined();
    expect(DOD_FALLBACK).toBeDefined();
  });

  it('notifyRouteMatched skips symbol lookups when _resFlags has telemetry bit clear', () => {
    const entry = {
      routeId: 7,
      routePattern: '/hello',
    } as HandlerEntry;

    const spy = vi.fn();
    const noTelCtx = makeCtx('/hello', false);
    Object.defineProperty(noTelCtx, Symbol.for('nr.telemetryCarrier'), {
      get() {
        spy();
        return undefined;
      },
    });
    expect(notifyRouteMatched(noTelCtx, entry, 'GET')).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();

    const onRouteMatched = vi.fn();
    const telCtx = makeCtx('/hello', true);
    (telCtx as unknown as Record<symbol, unknown>)[TELEMETRY_CONTEXT_KEY] = {
      observer: { onRouteMatched },
      token: 'tok',
    };
    notifyRouteMatched(telCtx, entry, 'GET');
    expect(onRouteMatched).toHaveBeenCalledWith('tok', 7, '/hello', 0);
  });
});
