import { describe, expect, expectTypeOf, it } from 'vitest';
import * as staticApi from '../index';
import type { DotfilesPolicy, NodeContext, NodeMiddleware, NormalizedStaticOptions, RangeResult, StaticContext, StaticOptions, StatsLike } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(staticApi).sort();

    const expectedRuntime = [
      'generateETag',
      'getMimeType',
      'isDotfile',
      'isFresh',
      'isScriptCapable',
      'normalizePrefix',
      'parseRange',
      'safeJoin',
      'statSafe',
      'stripPrefix',
      'sendFile',
      'serveStatic',
      'staticFiles',
      'createSendFile',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [DotfilesPolicy, NodeContext, NodeMiddleware, NormalizedStaticOptions, RangeResult, StaticContext, StaticOptions, StatsLike];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
