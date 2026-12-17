import { describe, expect, it } from 'vitest';
import { createApp } from '../../../core/src/index';
import { createRouter } from '../router';
import { parseSegments } from '../segment-trie';
import { RouterError } from '../errors';

describe('Router precedence and parameter constraint safety', () => {
  it('preserves strict static and constrained precedence across shared constrained nodes and DOD split buckets', async () => {
    const r = createRouter();
    for (let i = 0; i < 18; i++) {
      r.get(`/api/:v/:org/ep${i}`, (ctx) => ctx.json({ hit: `ep-${i}` }));
    }
    r.get('/api/:v/:org/profile', (ctx) => ctx.json({ hit: 'profile-unconstrained' }));
    r.get('/api/:v/:org<int>/:id', (ctx) => ctx.json({ hit: 'org-int-dyn', id: ctx.params.id }));

    const matchDirect = r.match('GET', '/api/v1/42/profile');
    const matcher = r.compileMatcher();
    const matchCompiled = matcher.match('GET', '/api/v1/42/profile');
    expect(matchDirect?.routePattern).toBe('/api/:v/:org<int>/:id');
    expect(matchCompiled?.route.pattern).toBe('/api/:v/:org<int>/:id');

    const app = createApp({ router: r });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/api/v1/42/profile'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hit: 'org-int-dyn', id: 'profile' });
    await app.close();
  });

  it('preserves segment precedence when constrained and unconstrained params share multi-param prefixes', async () => {
    const r = createRouter();
    r.get('/v1/:a<int>/other', (ctx) => ctx.json({ hit: 'other' }));
    r.get('/v1/:a<int>/y/z', (ctx) => ctx.json({ hit: 'static-yz' }));
    r.get('/v1/:a<slug>/y/:p', (ctx) => ctx.json({ hit: 'slug-dyn-p' }));

    expect(r.match('GET', '/v1/123/y/z')?.routePattern).toBe('/v1/:a<int>/y/z');
    expect(r.compileMatcher().match('GET', '/v1/123/y/z')?.route.pattern).toBe('/v1/:a<int>/y/z');

    const app = createApp({ router: r });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/v1/123/y/z'));
    expect(await res.json()).toEqual({ hit: 'static-yz' });
    await app.close();
  });

  it('rejects malformed underscore, ZWNJ, and ZWJ parameter names in linear time without ReDoS', () => {
    for (const ch of ['_', '\u200c', '\u200d']) {
      const payload = '/:a' + ch.repeat(26) + '!';
      const t0 = performance.now();
      expect(() => parseSegments(payload)).toThrowError(RouterError);
      expect(performance.now() - t0).toBeLessThan(100);
    }
  });
});
