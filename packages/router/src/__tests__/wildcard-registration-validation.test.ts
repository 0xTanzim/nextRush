import { describe, expect, it } from 'vitest';
import { RouterError } from '../errors';
import { createRouter } from '../index';

describe('wildcard registration validation (NR-RT-019)', () => {
  it('throws RouterError for non-terminal * in a route pattern', () => {
    const router = createRouter();
    expect(() => router.get('/admin/*/delete', (ctx) => ctx.send('ok'))).toThrow(RouterError);
    expect(() => router.get('/*/users', (ctx) => ctx.send('ok'))).toThrow(RouterError);
  });

  it('throws RouterError for ** double-star wildcard with a linear-time fix suggestion', () => {
    const router = createRouter();
    expect(() => router.get('/files/**', (ctx) => ctx.send('ok'))).toThrow(RouterError);
    expect(() => router.get('/**/users', (ctx) => ctx.send('ok'))).toThrow(RouterError);
    let caught: unknown;
    try {
      router.get('/files/**/**/**', (ctx) => ctx.send('ok'));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).toMatchObject({
      name: 'RouterError',
      code: 'NR_RTR_INVALID_WILDCARD',
      fix: expect.stringContaining('/files/*'),
    });
  });

  it('allows terminal * catch-all wildcard', () => {
    const router = createRouter();
    router.get('/files/*', (ctx) => ctx.json({ rest: ctx.params['*'] }));
    const hit = router.match('GET', '/files/a/b/c.txt');
    expect(hit?.params['*']).toBe('a/b/c.txt');
  });
});
