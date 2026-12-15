import { describe, expect, expectTypeOf, it } from 'vitest';
import * as corsApi from '../index';
import { CORS_HEADERS, DEFAULT_MAX_AGE, DEFAULT_METHODS, DEFAULT_OPTIONS_SUCCESS_STATUS, ORIGIN_HEADER, PREFLIGHT_INDICATORS, VARY_HEADER } from '../index';
import type { Context, CorsContext, CorsOptions, Middleware, Next, OriginOption, OriginValidator, SecuritySeverity } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols (default export excluded — vitest module namespace)', () => {
    const actualExports = Object.keys(corsApi).filter((k) => k !== 'default').sort();

    const expectedRuntime = [
      'cors',
      'CorsOptionsBuilder',
      'createCorsOptions',
      'devCors',
      'internalCors',
      'simpleCors',
      'staticAssetsCors',
      'strictCors',
      'createOriginCache',
      'isOriginAllowed',
      'isOriginInList',
      'isOriginMatchingPattern',
      'appendVary',
      'buildMethodList',
      'headerContains',
      'normalizeHeaders',
      'parseHeaderList',
      'setVaryHeaders',
      'isOriginSecure',
      'isRegexSafe',
      'isValidOriginFormat',
      'securityWarning',
      'CORS_HEADERS',
      'DEFAULT_MAX_AGE',
      'DEFAULT_METHODS',
      'DEFAULT_OPTIONS_SUCCESS_STATUS',
      'ORIGIN_HEADER',
      'PREFLIGHT_INDICATORS',
      'VARY_HEADER',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(corsApi.default).toBe(corsApi.cors);
    expect(CORS_HEADERS).toEqual({
      allowOrigin: 'Access-Control-Allow-Origin',
      allowMethods: 'Access-Control-Allow-Methods',
      allowHeaders: 'Access-Control-Allow-Headers',
      allowCredentials: 'Access-Control-Allow-Credentials',
      exposeHeaders: 'Access-Control-Expose-Headers',
      maxAge: 'Access-Control-Max-Age',
      allowPrivateNetwork: 'Access-Control-Allow-Private-Network',
    });
    expect(DEFAULT_MAX_AGE).toBe(86400);
    expect(DEFAULT_METHODS).toBe('GET,HEAD,PUT,PATCH,POST,DELETE,QUERY');
    expect(DEFAULT_OPTIONS_SUCCESS_STATUS).toBe(204);
    expect(ORIGIN_HEADER).toBe('Origin');
    expect(PREFLIGHT_INDICATORS).toEqual({
      method: 'access-control-request-method',
      headers: 'access-control-request-headers',
      privateNetwork: 'access-control-request-private-network',
    });
    expect(VARY_HEADER).toBe('Vary');
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [CorsContext, CorsOptions, OriginOption, OriginValidator, SecuritySeverity, Context, Middleware, Next];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
