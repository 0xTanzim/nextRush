import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';

const noop = (): void => {};

describe('route pattern control character rejection', () => {
  it.each([
    ['NUL', '/users\x00/profile'],
    ['LF', '/users\n/profile'],
    ['CR', '/users\r/profile'],
    ['HTAB', '/users\t/profile'],
    ['ESC', '/users\x1b[31m'],
    ['DEL', '/users\x7f/profile'],
    ['C1 start (0x80)', '/users\x80/profile'],
    ['C1 NEL (0x85)', '/users\x85/profile'],
    ['C1 CSI (0x9b)', '/users\x9b31m'],
    ['C1 end (0x9f)', '/users\x9f/profile'],
  ])('rejects route patterns containing %s with NR_RTR_INVALID_PATH', (_label, pattern) => {
    const router = createRouter();
    expect(() => router.get(pattern, noop)).toThrowError(
      expect.objectContaining({
        code: 'NR_RTR_INVALID_PATH',
      })
    );
    expect(router.compileRoutes()).toHaveLength(0);
  });

  it('rejects control characters introduced via router prefix', () => {
    const router = createRouter({ prefix: '/api\r\n' });
    expect(() => router.get('/health', noop)).toThrowError(
      expect.objectContaining({
        code: 'NR_RTR_INVALID_PATH',
      })
    );
  });

  it('accepts legitimate printable Unicode and percent-encoded literals', () => {
    const router = createRouter();
    expect(() => router.get('/café', noop)).not.toThrow();
    expect(() => router.get('/files/v1..2/report%2F2026.pdf', noop)).not.toThrow();
    expect(() => router.get('/space\xa0name', noop)).not.toThrow();
    expect(router.match('GET', '/café')?.handler).toBe(noop);
  });
});
