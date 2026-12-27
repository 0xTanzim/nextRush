import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { logger } from '../index.js';

describe('Adversarial overhaul — Logger correlation ID header/log injection (AO-10)', () => {
  it('rejects incoming x-request-id containing CRLF, control chars, or oversized payloads', async () => {
    const mw = logger({
      environment: 'production',
      minLevel: 'error',
      generateCorrelationId: true,
    });

    const payloads = [
      'abc\r\nX-Injected: evil',
      'abc\x1b[31mFAKE_LOG\x1b[0m',
      'a'.repeat(512),
    ];

    for (const badId of payloads) {
      const resHeaders = new Map<string, string>();
      const ctx = {
        method: 'GET',
        path: '/health',
        url: '/health',
        status: 200,
        headers: { 'x-request-id': badId },
        get(name: string) {
          return name.toLowerCase() === 'x-request-id' ? badId : undefined;
        },
        set(name: string, value: string | string[]) {
          resHeaders.set(name.toLowerCase(), Array.isArray(value) ? value.join(',') : value);
          return ctx;
        },
      } as unknown as Context;

      await mw(ctx, async () => {});
      const emitted = resHeaders.get('x-request-id');
      expect(emitted).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(emitted).not.toBe(badId);
      const hasCtl = (s: string): boolean => {
        for (let i = 0; i < s.length; i++) {
          const c = s.charCodeAt(i);
          if (c <= 0x1f || c === 0x7f) return true;
        }
        return false;
      };
      expect(hasCtl(emitted ?? '')).toBe(false);
      expect(emitted!.length).toBeLessThanOrEqual(128);
    }
  });
});
