import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  hdrBit,
  isBodylessMethod,
  isCookieOws,
  isHttpToken,
  isMutatingMethod,
  methodToId,
  parseContentLength,
} from '../http.js';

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

  it('keeps method ids injective across the HttpMethod domain', async () => {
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
    await fc.assert(
      fc.property(fc.constantFrom(...methods), (method) => {
        expect(methodToId(method)).toBeGreaterThanOrEqual(0);
        expect(methodToId(method)).toBeLessThanOrEqual(9);
      }),
      { numRuns: 50 }
    );
  });
});

describe('hdrBit', () => {
  it('always returns exactly one deterministic set bit, folding first-char ASCII case', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 64 }), (field) => {
        const bit = hdrBit(field);
        expect(Number.isInteger(bit)).toBe(true);
        expect(bit).not.toBe(0);
        expect(bit & (bit - 1)).toBe(0);
        expect(hdrBit(field)).toBe(bit);
      }),
      { numRuns: 300 }
    );
    await fc.assert(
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

describe('isBodylessMethod and isMutatingMethod', () => {
  it('classifies bodyless methods strictly by uppercase name', () => {
    expect(isBodylessMethod('GET')).toBe(true);
    expect(isBodylessMethod('HEAD')).toBe(true);
    expect(isBodylessMethod('OPTIONS')).toBe(true);
    expect(isBodylessMethod('TRACE')).toBe(true);
    expect(isBodylessMethod('POST')).toBe(false);
    expect(isBodylessMethod('PUT')).toBe(false);
    expect(isBodylessMethod('PATCH')).toBe(false);
    expect(isBodylessMethod('DELETE')).toBe(false);
    expect(isBodylessMethod('QUERY')).toBe(false);
    expect(isBodylessMethod('get')).toBe(false);
  });

  it('classifies mutating methods case-insensitively', () => {
    expect(isMutatingMethod('POST')).toBe(true);
    expect(isMutatingMethod('put')).toBe(true);
    expect(isMutatingMethod('Patch')).toBe(true);
    expect(isMutatingMethod('delete')).toBe(true);
    expect(isMutatingMethod('GET')).toBe(false);
    expect(isMutatingMethod('HEAD')).toBe(false);
    expect(isMutatingMethod('OPTIONS')).toBe(false);
    expect(isMutatingMethod('QUERY')).toBe(false);
  });
});

describe('isCookieOws and isHttpToken', () => {
  it('recognizes only SP (0x20) and HTAB (0x09) as cookie OWS', () => {
    expect(isCookieOws(0x20)).toBe(true);
    expect(isCookieOws(0x09)).toBe(true);
    expect(isCookieOws(0x0a)).toBe(false);
    expect(isCookieOws(0x0d)).toBe(false);
    expect(isCookieOws(0x1f)).toBe(false);
    expect(isCookieOws(0x21)).toBe(false);
    expect(isCookieOws(0x41)).toBe(false);
    expect(isCookieOws(0x7f)).toBe(false);
    expect(isCookieOws(0x80)).toBe(false);
  });

  it('validates HTTP token names against the tchar grammar', () => {
    expect(isHttpToken('Content-Type')).toBe(true);
    expect(isHttpToken('X_Custom!#$%&\'*+-.^_`|~09')).toBe(true);
    expect(isHttpToken('')).toBe(false);
    expect(isHttpToken('Bad Header')).toBe(false);
    expect(isHttpToken('Bad:Header')).toBe(false);
    expect(isHttpToken('Bad\r\nHeader')).toBe(false);
    expect(isHttpToken('Bad\x1fHeader')).toBe(false);
    expect(isHttpToken('Bad\x7fHeader')).toBe(false);
    expect(isHttpToken('Bad\x80Header')).toBe(false);
  });
});

describe('parseContentLength', () => {
  it('parses valid ASCII digits and rejects malformed or overflowing values mid-loop', () => {
    expect(parseContentLength(undefined)).toBeUndefined();
    expect(parseContentLength('')).toBeUndefined();
    expect(parseContentLength('0')).toBe(0);
    expect(parseContentLength('1024')).toBe(1024);
    expect(parseContentLength('007')).toBe(7);
    expect(parseContentLength('12a')).toBeUndefined();
    expect(parseContentLength('-1')).toBeUndefined();
    expect(parseContentLength(' 12')).toBeUndefined();
    expect(parseContentLength(String(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
    expect(parseContentLength('9007199254740992')).toBeUndefined();
    expect(parseContentLength('9'.repeat(400))).toBeUndefined();
  });
});
