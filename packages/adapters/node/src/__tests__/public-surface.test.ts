import { describe, expect, expectTypeOf, it } from 'vitest';
import * as adapterNodeApi from '../index';
import type { Application } from '../index';
import type { BodySource, Context, HttpMethod, Middleware, Runtime } from '../index';
import type { NodeContextOptions, ServeOptions, ServerInstance, GracefulShutdownOptions } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(adapterNodeApi).sort();

    const expectedRuntime = [
      'createHandler',
      'listen',
      'serve',

      'HttpError',
      'createNodeContext',
      'NodeContext',

      'BodyConsumedError',
      'BodyTooLargeError',
      'createEmptyBodySource',
      'createNodeBodySource',
      'EmptyBodySource',
      'NodeBodySource',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      ServeOptions,
      GracefulShutdownOptions,
      ServerInstance,
      NodeContextOptions,
      Application,
      BodySource,
      Context,
      HttpMethod,
      Middleware,
      Runtime,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
