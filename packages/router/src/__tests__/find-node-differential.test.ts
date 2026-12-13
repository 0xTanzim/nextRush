import type { HttpMethod, RouteHandler } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { findAllowedMethods, findNode } from '../find-node';
import { normalizePathForMatch } from '../matching';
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

function findNodeRecursive(node: TrieNode, segments: string[], index: number): TrieNode | null {
  if (index === segments.length) return node;
  const segment = segments[index];
  if (segment === undefined) return null;

  const staticChild = node.children.get(segment);
  if (staticChild) {
    const result = findNodeRecursive(staticChild, segments, index + 1);
    if (result) return result;
  }
  if (node.paramChild) {
    const result = findNodeRecursive(node.paramChild, segments, index + 1);
    if (result) return result;
  }
  if (node.wildcardChild) return node.wildcardChild;
  return null;
}

function refCollectAllowed(
  node: TrieNode,
  segments: readonly string[],
  index: number,
  seen: Set<HttpMethod>,
  out: HttpMethod[]
): void {
  if (index === segments.length) {
    for (const m of node.handlers.keys()) {
      if (!seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
    return;
  }
  const segment = segments[index]!;
  const staticChild = node.children.get(segment);
  if (staticChild) refCollectAllowed(staticChild, segments, index + 1, seen, out);
  if (node.paramChild) refCollectAllowed(node.paramChild, segments, index + 1, seen, out);
  if (node.wildcardChild) {
    for (const m of node.wildcardChild.handlers.keys()) {
      if (!seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
  }
}

function refAllowedMethods(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean
): HttpMethod[] {
  const normalized = normalizePathForMatch(path, caseSensitive, strict);
  const segments = normalized.split('/').filter(Boolean);
  const out: HttpMethod[] = [];
  refCollectAllowed(root, segments, 0, new Set(), out);
  return out;
}

function toSegments(path: string, caseSensitive: boolean, strict: boolean): string[] {
  return normalizePathForMatch(path, caseSensitive, strict).split('/').filter(Boolean);
}

function prodNode(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean
): TrieNode | null {
  return findNode(root, normalizePathForMatch(path, caseSensitive, strict), 1);
}

function refNode(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean
): TrieNode | null {
  return findNodeRecursive(root, toSegments(path, caseSensitive, strict), 0);
}

const ROUTES: ReadonlyArray<readonly [HttpMethod, string]> = [
  ['GET', '/'],
  ['GET', '/users'],
  ['POST', '/users'],
  ['GET', '/users/me'],
  ['GET', '/users/:id'],
  ['DELETE', '/users/:id'],
  ['GET', '/a/b/c'],
  ['GET', '/a/:x/c'],
  ['GET', '/a/b/d'],
  ['GET', '/files/*'],
  ['GET', '/g/:x/*'],
];

const PROBES: readonly string[] = [
  '/',
  '/users',
  '/users/',
  '/users/me',
  '/users/42',
  '/users/42/',
  '/a/b/c',
  '/a/b/d',
  '/a/b/x',
  '/files',
  '/files/a/b/c',
  '/g/1/rest/of/path',
  '/nope',
  '/users/1/2/3',
  '//a//b//c',
];

describe('HP-17 — findNode iterative rewrite: differential parity with recursion', () => {
  const root = buildRoot(ROUTES);

  it.each(PROBES)('returns the identical node (by reference) for %s', (path) => {
    expect(prodNode(path, root, false, false)).toBe(refNode(path, root, false, false));
  });

  it.each(PROBES)('findAllowedMethods returns the identical method set for %s', (path) => {
    expect(findAllowedMethods(path, root, false, false)).toEqual(
      refAllowedMethods(path, root, false, false)
    );
  });

  it('preserves static > param > wildcard precedence at a shared node', () => {
    const r = buildRoot([
      ['GET', '/p/me'],
      ['GET', '/p/:id'],
      ['GET', '/p/*'],
    ]);
    expect(findAllowedMethods('/p/me', r, false, false)).toEqual(['GET', 'HEAD']);
    const paramNode = prodNode('/p/other', r, false, false);
    expect(paramNode).toBe(refNode('/p/other', r, false, false));
    expect(paramNode?.paramName).toBe('id');
    const wildNode = prodNode('/p/a/b', r, false, false);
    expect(wildNode).toBe(refNode('/p/a/b', r, false, false));
    expect(wildNode?.type).toBe(2);
  });

  it('returns null identically on a miss', () => {
    expect(prodNode('/definitely/not/here', root, false, false)).toBeNull();
    expect(refNode('/definitely/not/here', root, false, false)).toBeNull();
  });

  it('treats an empty segment as a terminal (defensive: startPos landing on a slash)', () => {
    const r = buildRoot([['GET', '/a']]);
    const node = findNode(r, '/a//', 3);
    expect(node).not.toBeNull();
  });
});

describe('HP-17 — deep-path 405/OPTIONS safety (RED before the iterative rewrite)', () => {
  it('resolves a very deep matching path without a stack overflow', () => {
    const depth = 60_000;
    const root = buildRoot([['GET', '/' + Array.from({ length: depth }, (_, i) => `:p${i}`).join('/')]]);
    const deepPath = '/' + Array.from({ length: depth }, (_, i) => `x${i}`).join('/');
    expect(() => findAllowedMethods(deepPath, root, false, false)).not.toThrow();
    expect(findAllowedMethods(deepPath, root, false, false)).toEqual(['GET', 'HEAD']);
  });

  it('misses a deep-but-overshooting path without a stack overflow', () => {
    const depth = 60_000;
    const root = buildRoot([['GET', '/' + Array.from({ length: depth }, (_, i) => `:p${i}`).join('/')]]);
    const overshoot = '/' + Array.from({ length: depth + 1 }, (_, i) => `x${i}`).join('/');
    expect(() => findAllowedMethods(overshoot, root, false, false)).not.toThrow();
    expect(findAllowedMethods(overshoot, root, false, false)).toEqual([]);
  });
});

describe('findAllowed value fidelity (CodeRabbit review cases)', () => {
  it('validates constraints against original-case values when folding changes length', async () => {
    const { createRouter } = await import('../router');
    const router = createRouter();
    router.get('/\u0130/:id<slug>', () => undefined);
    const matcher = router.compileMatcher(router.compileRoutes());
    const hit = matcher.match('GET', '/\u0130/ABC');
    expect(hit).toBeNull();
    expect(matcher.findAllowed('/\u0130/ABC').allowed).toEqual([]);
    expect(matcher.findAllowed('/\u0130/abc').allowed).toContain('GET');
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
