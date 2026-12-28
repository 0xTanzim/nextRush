import { describe, expect, it, vi } from 'vitest';
import { createRouter, type MountDelta, type Router } from '../index';

describe('Router O(1) matchingOptions, childRouters, and MountDelta', () => {
  it('reads matchingOptions and childRouters in O(1) without calling compileRoutes()', () => {
    const parent = createRouter({ caseSensitive: true, strict: true, decode: false });
    const child = createRouter({ caseSensitive: true, strict: true, decode: false });
    child.get('/items', (ctx) => ctx.json({ ok: true }));

    const parentSpy = vi.spyOn(parent, 'compileRoutes');
    const childSpy = vi.spyOn(child, 'compileRoutes');

    const parentOpts = (parent as unknown as { matchingOptions?: Record<string, unknown> }).matchingOptions;
    expect(parentOpts).toEqual({
      prefix: '',
      caseSensitive: true,
      strict: true,
      decode: false,
    });
    expect(typeof parent.options).toBe('function');

    parent.mount('/v1', child);
    const children = (parent as unknown as { childRouters?: ReadonlySet<Router> }).childRouters;
    expect(children?.has(child)).toBe(true);

    expect(parentSpy).not.toHaveBeenCalled();
    expect(childSpy).not.toHaveBeenCalled();
  });

  it('collects MountDelta patterns and ordinals during mount() without calling compileRoutes()', () => {
    const parent = createRouter();
    const child = createRouter();
    child.get('/alpha', (ctx) => ctx.json({ a: 1 }));
    child.post('/beta', (ctx) => ctx.json({ b: 2 }));

    const parentSpy = vi.spyOn(parent, 'compileRoutes');
    const childSpy = vi.spyOn(child, 'compileRoutes');

    const delta: MountDelta = { patterns: [] };
    (parent as unknown as { mount(p: string, r: Router, d?: MountDelta): Router }).mount(
      '/svc',
      child,
      delta,
    );

    expect(delta.patterns).toEqual(
      expect.arrayContaining(['GET /svc/alpha', 'HEAD /svc/alpha', 'POST /svc/beta']),
    );
    expect(delta.ordinals).toHaveLength(1);
    expect(parentSpy).not.toHaveBeenCalled();
    expect(childSpy).not.toHaveBeenCalled();
  });
});
