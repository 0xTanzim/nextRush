import { describe, expect, expectTypeOf, it } from 'vitest';
import * as adapterDenoApi from '../index';
import type { Application } from '../index';
import type { BodySource, Context, HttpMethod, Middleware, Runtime } from '../index';
import type { ServeOptions, ServerInstance } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(adapterDenoApi).sort();

    const expectedRuntime = [
      'createHandler',
      'listen',
      'serve',

      'HttpError',
      'DenoContext',
      'createDenoContext',

      'EmptyBodySource',
      'createEmptyBodySource',

      'BodyConsumedError',
      'BodyTooLargeError',
      'ServerStartError',

      'isDeno',
      'isDenoRuntime',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [ServeOptions, ServerInstance, Application, BodySource, Context, HttpMethod, Middleware, Runtime];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
