import { describe, expect, it } from 'vitest';
import { ERROR_CATALOG, getErrorCatalogEntry } from '../catalog';
import { ERROR_CODES, GENERIC_ERROR_CODE, VALIDATION_ERROR_CODE } from '../codes';

describe('@nextrush/errors catalog', () => {
  it('has exactly one entry per canonical code, including generic and validation codes', () => {
    const canonical = new Set([...Object.values(ERROR_CODES), GENERIC_ERROR_CODE, VALIDATION_ERROR_CODE]);
    expect(Object.keys(ERROR_CATALOG).sort()).toEqual([...canonical].sort());
  });

  it('binds each entry to its code, status, docs URL, and non-empty fix', () => {
    for (const entry of Object.values(ERROR_CATALOG)) {
      expect(entry.docs).toBe(`https://nextrush.dev/docs/errors/${entry.code}`);
      expect(entry.fix.trim().length).toBeGreaterThan(0);
      expect(entry.title.trim().length).toBeGreaterThan(0);
    }
    expect(ERROR_CATALOG.NOT_FOUND).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(ERROR_CATALOG.TOO_MANY_REQUESTS).toMatchObject({ code: 'TOO_MANY_REQUESTS', status: 429 });
    expect(ERROR_CATALOG[GENERIC_ERROR_CODE]).toMatchObject({ status: 500 });
    expect(ERROR_CATALOG[VALIDATION_ERROR_CODE]).toMatchObject({ status: 400 });
  });

  it('returns entries for known codes and undefined for unknown codes', () => {
    expect(getErrorCatalogEntry('UNAUTHORIZED')).toMatchObject({ status: 401 });
    expect(getErrorCatalogEntry('MADE_UP_CODE')).toBeUndefined();
  });

  it('does not resolve prototype keys as catalog entries', () => {
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'prototype']) {
      expect(getErrorCatalogEntry(key)).toBeUndefined();
    }
  });

  it('is deeply immutable', () => {
    expect(Object.isFrozen(ERROR_CATALOG)).toBe(true);
    expect(Object.isFrozen(ERROR_CATALOG.NOT_FOUND)).toBe(true);
  });
});
