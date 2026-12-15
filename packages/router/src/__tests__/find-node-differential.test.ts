import type { HttpMethod, RouteHandler } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { findAllowedMethods, findNode } from '../find-node';
import { addRoute, type RegistrationState } from '../registration';
import { createNode, type TrieNode } from '../segment-trie';

const noop: RouteHandler = async () => {};

function buildRoot(
  routes: ReadonlyArray<readonly [HttpMethod, string]>,
  caseSensitive = false
): TrieNode {
  const root = createNode('');
  const state: RegistrationState = {
    root,
    caseSensitive,
    staticRoutes: new Map(),
    routeDefinitions: [],
    maxDepth: 0,
  };
  for (const [method, path] of routes) {
    addRoute(method, path, [noop], [], state);
  }
  return root;
}

describe('HP-17 — findNode iterative rewrite: differential parity with recursion', () => {
  it('treats an empty segment as a terminal (defensive: startPos landing on a slash)', () => {
    const r = buildRoot([['GET', '/a']]);
    const node = findNode(r, '/a//', 3);
    expect(node).toBe(r);
    expect(node?.segment).toBe('');
    expect([...(node?.handlers.keys() ?? [])]).toEqual([]);
  });
});

describe('HP-17 — deep-path 405/OPTIONS safety (RED before the iterative rewrite)', () => {
  it('resolves a very deep matching path and misses an overshooting one without stack overflow', () => {
    const depth = 60_000;
    const root = buildRoot([['GET', '/' + Array.from({ length: depth }, (_, i) => `:p${i}`).join('/')]]);
    const deepPath = '/' + Array.from({ length: depth }, (_, i) => `x${i}`).join('/');
    expect(findAllowedMethods(deepPath, root, false, false)).toEqual(['GET', 'HEAD']);
    const overshoot = '/' + Array.from({ length: depth + 1 }, (_, i) => `x${i}`).join('/');
    expect(findAllowedMethods(overshoot, root, false, false)).toEqual([]);
  });
});

describe('findAllowed value fidelity (CodeRabbit review cases)', () => {
  it('validates constraints against original-case values when folding changes length', async () => {
    const { createRouter } = await import('../router');
    const router = createRouter();
    router.get('/İ/:id<slug>', () => undefined);
    const matcher = router.compileMatcher(router.compileRoutes());
    const hit = matcher.match('GET', '/İ/ABC');
    expect(hit).toBeNull();
    expect(matcher.findAllowed('/İ/ABC').allowed).toEqual([]);
    expect(matcher.findAllowed('/İ/abc').allowed).toContain('GET');
  });

  it('selects Accept-Query from the winning QUERY route, not the first visited', async () => {
    const { acceptQuery, createRouter } = await import('../index');
    const router = createRouter();
    router.query('/api/:v<alpha>/:tail', acceptQuery(['application/json']), () => undefined);
    router.query('/api/:v<alnum>/fixed', acceptQuery(['text/plain']), () => undefined);
    const matcher = router.compileMatcher(router.compileRoutes());
    const info = matcher.findAllowed('/api/abc/fixed');
    expect(info.acceptQuery).toEqual(['text/plain']);
  });
});
