import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import type { Context } from '@nextrush/types';
import { createRedirectHandler } from '../redirect';

function createMockContext(params: Record<string, string> = {}): Context {
  return {
    method: 'GET',
    path: '/old',
    params,
    status: 200,
    body: undefined,
    set: vi.fn(),
  } as unknown as Context;
}

describe('createRedirectHandler redirect target security', () => {
  it('rejects generated unsafe static targets and accepts generated relative paths', async () => {
    const host = fc.stringMatching(/^[a-z0-9-]{1,24}\.example$/);
    const unsafeTarget = fc.oneof(
      fc.constantFrom('javascript:', 'data:', 'vbscript:', 'file:', 'ftp:').chain((scheme) =>
        fc.string().map((payload) => `${scheme}${payload}`)
      ),
      host.map((name) => `//${name}/next`),
      fc.string().map((suffix) => `/next\\${suffix}`),
      fc
        .constantFrom(0x00, 0x09, 0x0a, 0x0d, 0x1f, 0x7f)
        .map((code) => `/next${String.fromCharCode(code)}path`)
    );
    const relativePath = fc
      .array(fc.stringMatching(/^[A-Za-z0-9_-]{1,12}$/), { minLength: 1, maxLength: 5 })
      .map((segments) => `/${segments.join('/')}`);

    fc.assert(
      fc.property(unsafeTarget, (target) => {
        expect(() => createRedirectHandler(target, 302)).toThrowError(
          expect.objectContaining({ code: 'NR_RTR_UNSAFE_REDIRECT', status: 400 })
        );
      }),
      { seed: 20261224, numRuns: 100 }
    );
    await fc.assert(
      fc.asyncProperty(relativePath, async (target) => {
        const handler = createRedirectHandler(target, 302);
        const ctx = createMockContext();
        await handler(ctx, async () => undefined);
        expect(ctx.status).toBe(302);
        expect(ctx.set).toHaveBeenCalledWith('Location', target);
      }),
      { seed: 20261224, numRuns: 100 }
    );
  });

  it('rejects protocol-relative, backslash, non-root, unsafe-scheme, and control-char static targets', () => {
    const unsafeTargets = [
      '//evil.com',
      '//evil.com/path',
      '/\\evil.com',
      '\\/evil.com',
      '\\evil.com',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'ftp://evil.com/file',
      'relative/path',
      ' https://example.com/leading-space',
      '/\t/evil.com',
      '/safe\r\nSet-Cookie: injected=1',
      ':target',
      'https://example.com/:id',
      '//:host/path',
    ];

    for (const target of unsafeTargets) {
      expect(() => createRedirectHandler(target, 302), target).toThrowError(
        expect.objectContaining({
          code: 'NR_RTR_UNSAFE_REDIRECT',
          status: 400,
        })
      );
    }
  });

  it('allows safe static relative paths and explicit static http(s) URLs', async () => {
    const allowedTargets = [
      '/',
      '/new',
      '/api/v2/items?tab=all#top',
      'https://example.com/docs',
      'http://example.com:8080/health?ok=1',
      'HTTPS://example.com/case-scheme',
      'https://example.com/a:b',
    ];

    for (const target of allowedTargets) {
      const handler = createRedirectHandler(target, 301);
      const ctx = createMockContext();
      await handler(ctx, async () => undefined);
      expect(ctx.status).toBe(301);
      expect(ctx.set).toHaveBeenCalledWith('Location', target);
      expect(ctx.body).toBe('');
    }
  });

  it('rejects unsafe param expansions without setting Location', async () => {
    const cases: Array<{ template: string; params: Record<string, string> }> = [
      { template: '/:next', params: { next: '/evil.com' } },
      { template: '/:next', params: { next: '//evil.com' } },
      { template: '/:next', params: { next: '\\evil.com' } },
      { template: '/:next', params: { next: 'https://evil.com' } },
      { template: '/:next', params: { next: 'javascript:alert(1)' } },
      { template: '/:next', params: { next: 'data:text/html,hi' } },
      { template: '/:next', params: { next: 'vbscript:run' } },
      { template: '/users/:id', params: { id: 'foo\\bar' } },
      { template: '/users/:id', params: { id: 'https://evil.com' } },
      { template: '/users/:id', params: { id: '42\r\nX-Injected: yes' } },
      { template: '/users/:id', params: { id: '\t/evil.com' } },
      { template: '/users/:id', params: { id: 'a:b://evil.com' } },
    ];

    for (const { template, params } of cases) {
      const handler = createRedirectHandler(template, 302);
      const ctx = createMockContext(params);
      expect(() => handler(ctx, async () => undefined), `${template} ${JSON.stringify(params)}`).toThrowError(
        expect.objectContaining({
          code: 'NR_RTR_UNSAFE_REDIRECT',
          status: 400,
        })
      );
      expect(ctx.set).not.toHaveBeenCalled();
      expect(ctx.status).toBe(200);
    }
  });

  it('interpolates safe params and ignores inherited prototype keys', async () => {
    const handler = createRedirectHandler('/profiles/:id', 307);
    const ctx = createMockContext({ id: 'alice-42' });
    await handler(ctx, async () => undefined);
    expect(ctx.status).toBe(307);
    expect(ctx.set).toHaveBeenCalledWith('Location', '/profiles/alice-42');

    const rootParam = createRedirectHandler('/:section', 302);
    const missingCtx = createMockContext({});
    await rootParam(missingCtx, async () => undefined);
    expect(missingCtx.set).toHaveBeenCalledWith('Location', '/');

    const protoParam = createRedirectHandler('/items/:toString', 302);
    const protoCtx = createMockContext({});
    await protoParam(protoCtx, async () => undefined);
    expect(protoCtx.set).toHaveBeenCalledWith('Location', '/items/');
  });
});
