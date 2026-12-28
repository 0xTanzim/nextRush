import { describe, expect, it } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { CURRENT_IR_SCHEMA_VERSION, RouteCaps, StageKind } from '@nextrush/stage-meta';
import type { CompiledAppIR, CompiledRouteIR, GlobalStackStages, Middleware } from '@nextrush/types';
import { createPlanBuilder, extractClosedRouteMeta } from '../compiler/plan-builder';

const EMPTY_STACK: GlobalStackStages = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

function handler(): Promise<void> {
  return RESOLVED_PROMISE;
}

function route(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const fn: Middleware = handler;
  return {
    id: 1,
    method: 'GET',
    pattern: '/items',
    staticSegments: ['items'],
    params: [],
    isWildcard: false,
    allowHeader: 'GET, HEAD',
    caps: RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'h', fn }],
    handler: fn,
    autoHead: false,
    ...overrides,
  };
}

function ir(overrides: Partial<CompiledAppIR> = {}): CompiledAppIR {
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    routes: [route()],
    fallbackStages: [],
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: false,
    ...overrides,
  };
}

function invariantDetails(err: unknown): { invariant?: string } | undefined {
  return (err as NextRushError).details as { invariant?: string } | undefined;
}

describe('ClosedRouteMeta and PlanBuilder metadata safety', () => {
  it('omits arbitrary Map and Set metadata from ClosedRouteMeta while detecting cycles inside route metadata', () => {
    const cyclicMap = new Map<string, unknown>();
    const inner = { nested: 'value' };
    cyclicMap.set('entry', inner);
    const meta = { map: cyclicMap, set: new Set<unknown>([inner]) };
    const closed = extractClosedRouteMeta(meta as unknown as CompiledRouteIR['metadata']);
    expect(closed).toBeUndefined();

    cyclicMap.set('self', cyclicMap);
    expect(() =>
      createPlanBuilder(
        ir({
          routes: [
            route({
              id: 2,
              pattern: '/cyclic-map',
              metadata: { map: cyclicMap } as unknown as CompiledRouteIR['metadata'],
            }),
          ],
        }),
        EMPTY_STACK
      ).seal()
    ).toThrow(NextRushError);
  });

  it('rejects getter-defined and throwing authPolicy getters fail-closed in PlanBuilder', () => {
    const inheritedProto = {};
    Object.defineProperty(inheritedProto, 'authPolicy', {
      get: () => 'authenticated',
      enumerable: true,
    });
    const inheritedMeta = Object.create(inheritedProto) as Record<string, unknown>;
    const protectedIr = ir({
      routes: [
        route({
          id: 1,
          pattern: '/getter-auth',
          metadata: inheritedMeta as unknown as CompiledRouteIR['metadata'],
        }),
      ],
    });

    let downgradeErr: unknown;
    try {
      const builder = createPlanBuilder(protectedIr, EMPTY_STACK);
      builder.strengthenAuthPolicy(0, 'public');
    } catch (err) {
      downgradeErr = err;
    }
    expect(downgradeErr).toBeInstanceOf(NextRushError);
    expect((downgradeErr as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect(invariantDetails(downgradeErr)?.invariant).toBe('IR-INV-08');

    const throwingMeta: Record<string, unknown> = {};
    Object.defineProperty(throwingMeta, 'authPolicy', {
      get() {
        throw new Error('boom');
      },
      enumerable: true,
    });
    expect(() =>
      createPlanBuilder(
        ir({
          routes: [
            route({
              id: 2,
              pattern: '/throwing-auth',
              metadata: throwingMeta as unknown as CompiledRouteIR['metadata'],
            }),
          ],
        }),
        EMPTY_STACK
      ).strengthenAuthPolicy(0, 'authenticated')
    ).toThrow(/IR-INV-08/);
  });

  it('freezes closed metadata schema container returned by extractClosedRouteMeta', () => {
    const fakeStandard = { '~standard': { version: 1 } };
    const closed = extractClosedRouteMeta({
      request: { body: fakeStandard },
    } as unknown as CompiledRouteIR['metadata']);
    expect(Object.isFrozen(closed)).toBe(true);
    expect(Object.isFrozen(closed?.schemas)).toBe(true);
  });

  it('excludes arbitrary Date and Map properties from ClosedRouteMeta and keeps sealed routes frozen', () => {
    const current = ir({
      routes: [
        route({
          id: 2,
          pattern: '/frozen-date',
          metadata: { createdAt: new Date(0), tags: new Map([['a', 1]]) } as unknown as CompiledRouteIR['metadata'],
        }),
      ],
    });
    const builder = createPlanBuilder(current, EMPTY_STACK);
    expect(builder.getRouteMeta(0)).toBeUndefined();
    const sealed = builder.seal();
    expect(Object.isFrozen(sealed.ir.routes[0])).toBe(true);
  });

  it('keeps Standard Schema wrappers intact inside frozen ClosedRouteMeta schemas', () => {
    const originalValidate = (value: unknown) => ({ value: { ok: value } });
    const sourceSchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: originalValidate,
      },
    };
    const closed = extractClosedRouteMeta({
      request: { body: sourceSchema },
    } as unknown as CompiledRouteIR['metadata']);
    expect(Object.isFrozen(closed)).toBe(true);
    expect(Object.isFrozen(closed?.schemas)).toBe(true);
    expect(Object.isFrozen(closed?.schemas?.request)).toBe(true);
    expect(Object.isFrozen(closed?.schemas?.request?.body)).toBe(true);
    expect(closed?.schemas?.request?.body?.['~standard'].validate('x')).toEqual({
      value: { ok: 'x' },
    });
  });
});
