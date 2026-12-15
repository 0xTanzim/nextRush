import fc from 'fast-check';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ContentType,
  HTTP_METHODS,
  HttpStatus,
  hdrBit,
  methodToId,
  type CommonHttpMethod,
  type HttpMethod,
} from '../index';

describe('HTTP_METHODS', () => {
  it('is exactly the default-routing tuple, excluding TRACE and CONNECT', () => {
    expect(HTTP_METHODS).toEqual(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'QUERY', 'HEAD', 'OPTIONS']);
    expect(HTTP_METHODS).toHaveLength(8);
    expect(HTTP_METHODS).not.toContain('TRACE');
    expect(HTTP_METHODS).not.toContain('CONNECT');
    expectTypeOf<typeof HTTP_METHODS>().toEqualTypeOf<
      readonly ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'QUERY', 'HEAD', 'OPTIONS']
    >();
    expectTypeOf<'TRACE'>().toExtend<HttpMethod>();
    expectTypeOf<'CONNECT'>().toExtend<HttpMethod>();
    expectTypeOf<'TRACE'>().not.toExtend<CommonHttpMethod>();
    expectTypeOf<'QUERY'>().toExtend<CommonHttpMethod>();
  });
});

describe('methodToId', () => {
  it('maps every recognized method to a stable id and unknown methods to -1', () => {
    expect(methodToId('GET')).toBe(0);
    expect(methodToId('POST')).toBe(1);
    expect(methodToId('PUT')).toBe(2);
    expect(methodToId('DELETE')).toBe(3);
    expect(methodToId('PATCH')).toBe(4);
    expect(methodToId('HEAD')).toBe(5);
    expect(methodToId('OPTIONS')).toBe(6);
    expect(methodToId('CONNECT')).toBe(7);
    expect(methodToId('TRACE')).toBe(8);
    expect(methodToId('QUERY')).toBe(9);
    expect(methodToId('get')).toBe(-1);
    expect(methodToId('')).toBe(-1);
    expect(methodToId('CUSTOM')).toBe(-1);
  });

  it('keeps method ids injective across the HttpMethod domain', () => {
    const methods = [
      'GET',
      'POST',
      'PUT',
      'DELETE',
      'PATCH',
      'HEAD',
      'OPTIONS',
      'CONNECT',
      'TRACE',
      'QUERY',
    ] as const;
    const ids = methods.map((m) => methodToId(m));
    expect(new Set(ids).size).toBe(methods.length);
    fc.assert(
      fc.property(fc.constantFrom(...methods), (method) => {
        expect(methodToId(method)).toBeGreaterThanOrEqual(0);
        expect(methodToId(method)).toBeLessThanOrEqual(9);
      }),
      { numRuns: 50 }
    );
  });
});

describe('HttpStatus and ContentType tables', () => {
  it('pins the canonical status codes and media types exactly (count-sensitive)', () => {
    expect(Object.keys(HttpStatus)).toHaveLength(49);
    expect(HttpStatus.OK).toBe(200);
    expect(HttpStatus.CREATED).toBe(201);
    expect(HttpStatus.NO_CONTENT).toBe(204);
    expect(HttpStatus.MOVED_PERMANENTLY).toBe(301);
    expect(HttpStatus.TEMPORARY_REDIRECT).toBe(307);
    expect(HttpStatus.BAD_REQUEST).toBe(400);
    expect(HttpStatus.NOT_FOUND).toBe(404);
    expect(HttpStatus.IM_A_TEAPOT).toBe(418);
    expect(HttpStatus.TOO_MANY_REQUESTS).toBe(429);
    expect(HttpStatus.UNAVAILABLE_FOR_LEGAL_REASONS).toBe(451);
    expect(HttpStatus.INTERNAL_SERVER_ERROR).toBe(500);
    expect(HttpStatus.NETWORK_AUTH_REQUIRED).toBe(511);
    expectTypeOf<typeof HttpStatus.OK>().toEqualTypeOf<200>();
    expectTypeOf<typeof HttpStatus.IM_A_TEAPOT>().toEqualTypeOf<418>();
    expect(ContentType).toEqual({
      JSON: 'application/json',
      HTML: 'text/html',
      TEXT: 'text/plain',
      XML: 'application/xml',
      FORM: 'application/x-www-form-urlencoded',
      MULTIPART: 'multipart/form-data',
      OCTET_STREAM: 'application/octet-stream',
    });
    expectTypeOf<typeof ContentType.JSON>().toEqualTypeOf<'application/json'>();
  });
});

describe('hdrBit', () => {
  it('always returns exactly one deterministic set bit, folding first-char ASCII case', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 64 }), (field) => {
        const bit = hdrBit(field);
        expect(Number.isInteger(bit)).toBe(true);
        expect(bit).not.toBe(0);
        expect(bit & (bit - 1)).toBe(0);
        expect(hdrBit(field)).toBe(bit);
      }),
      { numRuns: 300 }
    );
    fc.assert(
      fc.property(fc.string({ maxLength: 32 }), (rest) => {
        expect(hdrBit(`A${rest}`)).toBe(hdrBit(`a${rest}`));
      }),
      { numRuns: 200 }
    );
    expect(hdrBit('8')).toBe(-2147483648);
    expect(hdrBit('')).toBe(1);
    expect(hdrBit('content-type')).not.toBe(0);
  });
});
