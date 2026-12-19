import { describe, expect, it, vi } from 'vitest';
import type { HttpMethod, Middleware, RouteEntry } from '@nextrush/types';
import { GroupRouter, type GroupRouterHost } from '../group-router';

describe('GroupRouter.redirect', () => {
  it('computes fullPath once per redirect registration and registers all redirect methods', () => {
    const registered: Array<{ method: HttpMethod; path: string }> = [];
    const host: GroupRouterHost = {
      _addGroupRoute(method, path) {
        registered.push({ method, path });
      },
    };

    const group = new GroupRouter(host, '/api/v1', [] as Middleware[]);
    const fullPathSpy = vi.spyOn(
      group as unknown as { fullPath(path: string): string },
      'fullPath'
    );

    group.redirect('/old', '/new', 308);

    expect(fullPathSpy).toHaveBeenCalledTimes(1);
    expect(fullPathSpy).toHaveBeenCalledWith('/old');
    expect(registered).toEqual([
      { method: 'GET', path: '/api/v1/old' },
      { method: 'HEAD', path: '/api/v1/old' },
      { method: 'POST', path: '/api/v1/old' },
      { method: 'PUT', path: '/api/v1/old' },
      { method: 'PATCH', path: '/api/v1/old' },
      { method: 'DELETE', path: '/api/v1/old' },
      { method: 'QUERY', path: '/api/v1/old' },
    ]);
  });

  it('registers only GET and HEAD for 301 redirects with the prefixed path', () => {
    const registered: Array<{ method: HttpMethod; path: string; entries: RouteEntry[] }> = [];
    const host: GroupRouterHost = {
      _addGroupRoute(method, path, entries) {
        registered.push({ method, path, entries });
      },
    };

    const group = new GroupRouter(host, '/docs', [] as Middleware[]);
    group.redirect('legacy', '/docs/current');

    expect(registered.map((r) => [r.method, r.path])).toEqual([
      ['GET', '/docs/legacy'],
      ['HEAD', '/docs/legacy'],
    ]);
  });
});
