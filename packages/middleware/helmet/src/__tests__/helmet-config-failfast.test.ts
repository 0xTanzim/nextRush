import { describe, expect, it, vi } from 'vitest';
import { helmet } from '../middleware.js';
import type { Context } from '@nextrush/types';
import type { HelmetContext } from '../types.js';

function createCtx(): { ctx: Context; headers: Map<string, string> } {
  const headers = new Map<string, string>();
  const ctx: HelmetContext = {
    method: 'GET',
    path: '/',
    status: 200,
    set(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    remove(name: string) {
      headers.delete(name.toLowerCase());
    },
  };
  return { ctx: ctx as unknown as Context, headers };
}

describe('helmet config validation and xssFilter contract consistency', () => {
  it('fails fast synchronously on invalid hsts options', () => {
    expect(() => helmet({ hsts: { maxAge: -1 } })).toThrow(/HSTS Error/i);
  });

  it('fails fast synchronously on invalid reportingEndpoints names with HELMET_INVALID_REPORTING_ENDPOINT', () => {
    const invalidNames = ['', 'bad=name', 'a, b', 'a;b', 'a"b'];
    for (const name of invalidNames) {
      expect(() =>
        helmet({ reportingEndpoints: { [name]: 'https://reports.example.com/v1' } })
      ).toThrow(expect.objectContaining({ code: 'HELMET_INVALID_REPORTING_ENDPOINT' }));
    }
  });

  it('fails fast synchronously on reportingEndpoints URLs containing quotes or control characters', () => {
    expect(() =>
      helmet({ reportingEndpoints: { default: 'https://reports.example.com/"x' } })
    ).toThrow(expect.objectContaining({ code: 'HELMET_INVALID_REPORTING_ENDPOINT' }));

    expect(() =>
      helmet({ reportingEndpoints: { default: 'https://reports.example.com/\r\nX-Bad: 1' } })
    ).toThrow(expect.objectContaining({ code: 'HELMET_INVALID_HEADER_VALUE' }));
  });

  it('preserves the documented xssFilter default vs explicit false vs true contract', async () => {
    const next = vi.fn().mockResolvedValue(undefined);

    const def = createCtx();
    await helmet()(def.ctx, next);
    expect(def.headers.get('x-xss-protection')).toBe('0');

    const explicitFalse = createCtx();
    await helmet({ xssFilter: false })(explicitFalse.ctx, next);
    expect(explicitFalse.headers.has('x-xss-protection')).toBe(false);

    const explicitTrue = createCtx();
    await helmet({ xssFilter: true })(explicitTrue.ctx, next);
    expect(explicitTrue.headers.get('x-xss-protection')).toBe('1; mode=block');
  });
});
