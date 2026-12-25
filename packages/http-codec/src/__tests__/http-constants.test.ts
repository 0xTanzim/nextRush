import { describe, expect, expectTypeOf, it } from 'vitest';
import type { CommonHttpMethod, HttpMethod } from '@nextrush/types';
import { ContentType, HTTP_METHODS, HttpStatus } from '../http.js';
import {
  BODY_READER,
  GET_RESPONSE_HEADER_KEY,
  OUTGOING_RESPONSE,
  REMOVE_RESPONSE_HEADER_KEY,
  SET_TRUSTED_HEADERS,
} from '../symbols.js';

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

describe('http-codec global symbol identities', () => {
  it('preserves exact Symbol.for keys across package instances', () => {
    expect(OUTGOING_RESPONSE).toBe(Symbol.for('nextrush.outgoing.response'));
    expect(BODY_READER).toBe(Symbol.for('@nextrush/body-reader'));
    expect(SET_TRUSTED_HEADERS).toBe(Symbol.for('nr.th'));
    expect(GET_RESPONSE_HEADER_KEY).toBe(Symbol.for('nextrush.getResponseHeader'));
    expect(REMOVE_RESPONSE_HEADER_KEY).toBe(Symbol.for('nextrush.removeResponseHeader'));
  });
});
