import { describe, expect, expectTypeOf, it } from 'vitest';
import * as routerApi from '../index';
import * as routerAxApi from '../ax';
import { NodeType } from '../index';
import type {
  HandlerEntry,
  HttpMethod,
  Middleware,
  ParsedSegment,
  Route,
  RouteGroup,
  RouteHandler,
  RouteMatch,
  RouterInterface,
  RouterOptions,
  TrieNode,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(routerApi).sort();

    const expectedRuntime = [
      'acceptQuery',
      'buildCompiledRoutes',
      'compileParamConstraint',
      'constraintKey',
      'createCompiledMatcher',
      'createRouter',
      'endpoint',
      'parseParamSegment',
      'Router',
      'createNode',
      'NodeType',
      'parseSegments',
      'canonicalizePath',
      'hasDotSegment',
      'methodToId',
      'settleHandlerReturn',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(typeof NodeType).toBe('object');
    expect(routerApi.methodToId('GET')).toBe(0);
    expect(routerApi.methodToId('HEAD')).toBe(5);
  });

  it('exports the intended @nextrush/router/ax runtime symbols', () => {
    expect(Object.keys(routerAxApi).sort()).toEqual([
      'doctorRouter',
      'explainRoute',
      'inspectRouter',
    ]);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      RouteGroup,
      HandlerEntry,
      ParsedSegment,
      TrieNode,
      HttpMethod,
      Middleware,
      Route,
      RouteHandler,
      RouteMatch,
      RouterInterface,
      RouterOptions,
    ];
    expectTypeOf<Surface>().not.toBeNever();
    expectTypeOf<RouterInterface['compileRoutes']>().toBeFunction();
    expectTypeOf<RouterInterface['compileMatcher']>().toBeFunction();
  });
});
