import { describe, expect, expectTypeOf, it } from 'vitest';
import * as adapterEdgeApi from '../index';
import type {
  BodySource,
  CloudflareFetchHandler,
  Context,
  EdgeExecutionContext,
  EdgeRuntimeInfo,
  FetchHandler,
  FetchHandlerOptions,
  HttpMethod,
  Middleware,
  Runtime,
  RuntimeCapabilities,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(adapterEdgeApi).sort();

    const expectedRuntime = [
      'createCloudflareHandler',
      'createFetchHandler',
      'createHandler',
      'createNetlifyHandler',
      'createVercelHandler',
      'DEFAULT_EDGE_TIMEOUT_MS',

      'EdgeContext',
      'createEdgeContext',

      'HttpError',

      'createEmptyBodySource',
      'createWebBodySource',
      'EmptyBodySource',
      'WebBodySource',

      'BodyConsumedError',
      'BodyTooLargeError',

      'detectEdgeRuntime',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      CloudflareFetchHandler,
      FetchHandler,
      FetchHandlerOptions,
      EdgeExecutionContext,
      EdgeRuntimeInfo,
      BodySource,
      Context,
      HttpMethod,
      Middleware,
      Runtime,
      RuntimeCapabilities,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
