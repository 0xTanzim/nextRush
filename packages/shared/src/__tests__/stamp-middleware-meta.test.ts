import { describe, expect, it } from 'vitest';
import { stampMiddlewareMeta } from '../executor/middleware';
import { MIDDLEWARE_META } from '@nextrush/types';

describe('stampMiddlewareMeta', () => {
  it('returns the same function with non-enumerable middleware metadata', () => {
    const middleware = () => {};
    const meta = { name: 'test' };
    expect(stampMiddlewareMeta(middleware, meta)).toBe(middleware);
    expect(Object.getOwnPropertyDescriptor(middleware, MIDDLEWARE_META)).toEqual({ value: meta, writable: false, enumerable: false, configurable: false });
  });

  it('supports configurable metadata when explicitly requested', () => {
    const middleware = () => {};
    const meta = { name: 'redefinable' };
    expect(stampMiddlewareMeta(middleware, meta, { configurable: true })).toBe(middleware);
    expect(Object.getOwnPropertyDescriptor(middleware, MIDDLEWARE_META)).toEqual({
      value: meta,
      writable: false,
      enumerable: false,
      configurable: true,
    });
  });
});
