import { describe, expect, it } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { StageKind } from '@nextrush/stage-meta';
import type { CompiledRouteIR } from '@nextrush/types';
import {
  verifyCompiledAppFast,
} from '../compiler/ir-verify-fast';

function makeRoute(metadata: unknown): CompiledRouteIR {
  const handler = () => undefined;
  return {
    id: 2,
    method: 'GET',
    pattern: '/meta',
    handler,
    stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
    params: [],
    staticSegments: ['meta'],
    isWildcard: false,
    autoHead: false,
    allowHeader: 'GET, HEAD',
    caps: 0,
    executionTier: 'route-first-lean',
    metadata: metadata as CompiledRouteIR['metadata'],
  };
}

function expectIrInv11(fn: () => unknown): void {
  try {
    fn();
    expect.unreachable('Expected NR_IR_INVARIANT_VIOLATION IR-INV-11');
  } catch (err) {
    expect(err).toBeInstanceOf(NextRushError);
    const nr = err as NextRushError;
    expect(nr.code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect(nr.details?.invariant).toBe('IR-INV-11');
  }
}

describe('verifyAndFreezeRouteMeta canonical IR-INV-11 cycle detection', () => {
  it('rejects all 7 cycle classes and depth > 64 cycles with IR-INV-11', () => {
    const arrSelf: unknown[] & { self?: unknown } = [];
    arrSelf.self = arrSelf;
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute({ arr: arrSelf })], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );

    const mapSelf = new Map<string, unknown>() as Map<string, unknown> & { self?: unknown };
    mapSelf.self = mapSelf;
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute({ map: mapSelf })], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );

    const setSelf = new Set<unknown>() as Set<unknown> & { self?: unknown };
    setSelf.self = setSelf;
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute({ set: setSelf })], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );

    const dateSelf = new Date() as Date & { self?: unknown };
    dateSelf.self = dateSelf;
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute({ date: dateSelf })], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );

    const u8Self = new Uint8Array([1, 2, 3]) as Uint8Array & { self?: unknown };
    u8Self.self = u8Self;
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute({ bin: u8Self })], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );

    const nonEnumCycle: Record<string, unknown> = {};
    Object.defineProperty(nonEnumCycle, 'hidden', {
      value: nonEnumCycle,
      enumerable: false,
    });
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute(nonEnumCycle)], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );

    const nullProtoCycle = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(nullProtoCycle, 'constructor', {
      value: nullProtoCycle,
      enumerable: true,
    });
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute(nullProtoCycle)], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );

    const deepRoot: Record<string, unknown> = {};
    let cursor = deepRoot;
    for (let i = 0; i < 70; i++) {
      const next: Record<string, unknown> = {};
      cursor.next = next;
      cursor = next;
    }
    cursor.loop = deepRoot;
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute(deepRoot)], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );

    const schemaRoot: Record<string, unknown> = {
      '~standard': { version: 1, vendor: 'test', validate: (v: unknown) => ({ value: v }) },
    };
    schemaRoot.self = schemaRoot;
    expectIrInv11(() =>
      verifyCompiledAppFast([makeRoute(schemaRoot)], [], { guardSegments: [] }, {
        caseSensitive: false,
        strict: false,
      })
    );
  });

  it('accepts shared non-cyclic diamond DAG references without falsely flagging cycles', () => {
    const leaf = { count: 42 };
    const mid = { leafA: leaf, leafB: leaf };
    const meta = {
      first: mid,
      second: mid,
      list: [leaf, mid, leaf],
      map: new Map([['k', leaf]]),
      set: new Set([leaf]),
    };
    const route = makeRoute(meta);
    const routes = [route];

    verifyCompiledAppFast(routes, [], { guardSegments: [] }, {
      caseSensitive: false,
      strict: false,
    });

    const frozen = routes[0]!.metadata as Record<string, unknown>;
    expect(frozen).toEqual(meta);
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.first)).toBe(true);
    expect(Object.isFrozen((frozen.first as { leafA: object }).leafA)).toBe(true);
  });
});
