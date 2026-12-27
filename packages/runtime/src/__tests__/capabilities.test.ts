import { describe, expect, it } from 'vitest';
import { CapabilityNotInitializedError } from '@nextrush/errors';
import {
  UNINITIALIZED_COOKIES as ERRORS_UNINITIALIZED_COOKIES,
  UNINITIALIZED_SIGNED_COOKIES as ERRORS_UNINITIALIZED_SIGNED_COOKIES,
} from '@nextrush/errors/capabilities';
import { UNINITIALIZED_COOKIES, UNINITIALIZED_SIGNED_COOKIES } from '../capabilities';

describe('UNINITIALIZED_COOKIES', () => {
  it('exposes the exact stub surface', () => {
    expect(Object.keys(UNINITIALIZED_COOKIES).sort()).toEqual([
      'all',
      'delete',
      'get',
      'has',
      'set',
      'signed',
    ]);
    expect(Object.keys(UNINITIALIZED_SIGNED_COOKIES).sort()).toEqual(['delete', 'get', 'set']);
    expect(UNINITIALIZED_COOKIES.signed).toBe(UNINITIALIZED_SIGNED_COOKIES);
  });

  it('every plain operation throws COOKIES_NOT_INITIALIZED', () => {
    for (const invoke of [
      () => UNINITIALIZED_COOKIES.get('a'),
      () => UNINITIALIZED_COOKIES.set('a', 'b'),
      () => UNINITIALIZED_COOKIES.delete('a'),
      () => UNINITIALIZED_COOKIES.all(),
      () => UNINITIALIZED_COOKIES.has('a'),
    ]) {
      expect(invoke).toThrow(CapabilityNotInitializedError);
      try {
        invoke();
      } catch (error) {
        expect((error as CapabilityNotInitializedError).code).toBe('COOKIES_NOT_INITIALIZED');
        expect((error as CapabilityNotInitializedError).capability).toBe('cookies');
      }
    }
  });

  it('every signed operation throws SIGNED_COOKIES_NOT_INITIALIZED', () => {
    for (const invoke of [
      () => UNINITIALIZED_COOKIES.signed.get('a'),
      () => UNINITIALIZED_COOKIES.signed.set('a', 'b'),
      () => UNINITIALIZED_COOKIES.signed.delete('a'),
    ]) {
      expect(invoke).toThrow(CapabilityNotInitializedError);
      try {
        invoke();
      } catch (error) {
        expect((error as CapabilityNotInitializedError).code).toBe('SIGNED_COOKIES_NOT_INITIALIZED');
        expect((error as CapabilityNotInitializedError).capability).toBe('signedCookies');
      }
    }
  });

  it('the diagnostic message contains WHAT, WHY, HOW, WHERE', () => {
    try {
      UNINITIALIZED_COOKIES.get('session');
      throw new Error('unreachable');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('cookies');
      expect(message).toContain('not initialized');
      expect(message).toContain('app.use(cookies())');
      expect(message).toContain('docs/reference/cookies');
    }
  });

  it('is frozen and process-shared with @nextrush/errors/capabilities', () => {
    expect(Object.isFrozen(UNINITIALIZED_COOKIES)).toBe(true);
    expect(UNINITIALIZED_COOKIES.signed).toBe(UNINITIALIZED_SIGNED_COOKIES);
    expect(UNINITIALIZED_COOKIES).toBe(ERRORS_UNINITIALIZED_COOKIES);
    expect(UNINITIALIZED_SIGNED_COOKIES).toBe(ERRORS_UNINITIALIZED_SIGNED_COOKIES);
  });
});
