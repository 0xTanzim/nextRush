import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';
import { parseSegments, type TrieNode } from '../compiled-trie';
import { RouterError } from '../errors';

describe('Router precedence and parameter constraint safety', () => {
  it('rejects malformed underscore, ZWNJ, and ZWJ parameter names in linear time without ReDoS', () => {
    for (const ch of ['_', '\u200c', '\u200d']) {
      const payload = '/:a' + ch.repeat(26) + '!';
      const t0 = performance.now();
      expect(() => parseSegments(payload)).toThrow(RouterError);
      expect(performance.now() - t0).toBeLessThan(100);
    }
  });

  it('invokes each constrained validator at most once per depth step during backtracking', () => {
    const r = createRouter();
    r.get('/v1/:a<int>/only-int', () => {});
    r.get('/v1/:a<slug>/only-slug', () => {});
    r.get('/v1/:a<alpha>/only-alpha', () => {});

    const root = (r as unknown as { root: TrieNode }).root;
    const v1 = root.children.get('v1')!;
    const counts: number[] = [];
    for (const child of v1.constrainedParamChildren!) {
      const orig = child.constraintValidator!;
      const idx = counts.length;
      counts.push(0);
      child.constraintValidator = (v: string) => {
        counts[idx]!++;
        return orig(v);
      };
    }

    const hit = r.match('GET', '/v1/42/only-slug');
    expect(hit?.routePattern).toBe('/v1/:a<slug>/only-slug');
    for (const c of counts) {
      expect(c).toBeLessThanOrEqual(1);
    }
  });

  it('registers many distinct constrained children cleanly via lazy constraintKey index', () => {
    const r = createRouter();
    const kinds = ['int', 'uuid', 'slug', 'alpha', 'alnum', 'prod+v1|dev+v1', 'us|eu'] as const;
    for (const kind of kinds) {
      r.get(`/items/:id<${kind}>/detail`, () => {});
    }
    const root = (r as unknown as { root: TrieNode }).root;
    expect(root.children.get('items')!.constrainedParamMap?.size).toBe(7);
    expect(r.match('GET', '/items/123/detail')?.routePattern).toBe('/items/:id<int>/detail');
    expect(r.match('GET', '/items/deadbeef/detail')?.routePattern).toBe('/items/:id<slug>/detail');
    expect(r.match('GET', '/items/prod+v1/detail')?.routePattern).toBe(
      '/items/:id<prod+v1|dev+v1>/detail'
    );
    expect(r.match('GET', '/items/a!b/detail')).toBeNull();
  });

  it('rolls back newly created constrained param nodes when a later segment fails validation', () => {
    const r = createRouter();
    r.get('/items/:id<int>/detail', () => {});
    const root = (r as unknown as { root: TrieNode }).root;
    const items = root.children.get('items')!;
    expect(items.constrainedParamChildren).toHaveLength(1);

    expect(() => r.get('/items/:uuid<uuid>/:uuid', () => {})).toThrow(RouterError);
    expect(() => r.get('/items/:uuid<uuid>/:bad<__missing_constraint__>', () => {})).toThrow(
      RouterError
    );
    expect(() => r.get('/items/:uuid<uuid>/**/tail', () => {})).toThrow(RouterError);
    expect(() => r.get('/items/:uuid<uuid>/*/tail', () => {})).toThrow(RouterError);

    expect(items.constrainedParamChildren).toHaveLength(1);
    expect(items.constrainedParamChildren![0]!.paramName).toBe('id');
    expect(r.match('GET', '/items/550e8400-e29b-41d4-a716-446655440000/anything')).toBeNull();

    expect(() => r.get('/items/:otherName<uuid>/ok', () => {})).not.toThrow();
    expect(r.match('GET', '/items/550e8400-e29b-41d4-a716-446655440000/ok')?.routePattern).toBe(
      '/items/:otherName<uuid>/ok'
    );
  });

  it('rolls back constrainedParamMap, static, param, wildcard, and depth metadata on failed addRoute', () => {
    const r = createRouter();
    const kinds = ['int', 'slug', 'alpha', 'alnum'] as const;
    for (const kind of kinds) {
      r.get(`/box/:id<${kind}>/ok`, () => {});
    }
    const routerInternals = r as unknown as { root: TrieNode; maxDepth: number };
    const box = routerInternals.root.children.get('box')!;
    expect(box.constrainedParamChildren).toHaveLength(4);
    expect(box.constrainedParamMap).toBeUndefined();
    const beforeMaxDepth = routerInternals.maxDepth;
    const beforeBoxMask = box.depthMask;

    expect(() => r.get('/box/:u<uuid>/nested/:u', () => {})).toThrow(RouterError);
    expect(box.constrainedParamChildren).toHaveLength(4);
    expect(box.constrainedParamMap).toBeUndefined();
    expect(box.depthMask).toBe(beforeBoxMask);
    expect(routerInternals.maxDepth).toBe(beforeMaxDepth);

    expect(() => r.get('/fresh-prefix/:seg/**/bad', () => {})).toThrow(RouterError);
    expect(routerInternals.root.children.has('fresh-prefix')).toBe(false);
    expect(routerInternals.maxDepth).toBe(beforeMaxDepth);

    r.get('/dup/:id<int>/ok', () => {});
    const dupDepthBefore = routerInternals.maxDepth;
    expect(() => r.get('/dup/:id<int>/ok', () => {})).toThrow(RouterError);
    expect(routerInternals.maxDepth).toBe(dupDepthBefore);

    expect(() => r.get('/box/:other<uuid>/ok', () => {})).not.toThrow();
    expect(box.constrainedParamMap?.size).toBe(5);
  });
});
