import { describe, expect, expectTypeOf, it } from 'vitest';
import * as adapterNextjsApi from '../index';
import type {
  AppSource,
  NextHandlerOptions,
  NextRouteContext,
  NextRouteHandler,
  NextRouteHandlerSet,
  NextRouteHandlers,
  NextRouteParams,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(adapterNextjsApi).sort();

    const expectedRuntime = ['handle'].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      AppSource,
      NextHandlerOptions,
      NextRouteContext,
      NextRouteHandler,
      NextRouteHandlerSet,
      NextRouteHandlers,
      NextRouteParams,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
