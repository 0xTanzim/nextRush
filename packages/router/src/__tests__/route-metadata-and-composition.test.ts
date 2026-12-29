import { describe, expect, it } from 'vitest';
import type { HttpMethod, RouteHandler, StandardSchemaV1 } from '@nextrush/types';
import { copyRoutes } from '../composition';
import { mergeContributions } from '../route-metadata';
import { createNode } from '../compiled-trie';

const schema = (id: string): StandardSchemaV1 =>
  ({
    '~standard': {
      version: 1,
      vendor: id,
      validate: (value: unknown) => ({ value }),
    },
  }) as StandardSchemaV1;

const noop: RouteHandler = async () => {};

describe('mergeContributions merges in place without mutating inputs', () => {
  it('returns undefined for an empty list', () => {
    expect(mergeContributions([])).toBeUndefined();
  });

  it('deduplicates acceptQuery and merges nested objects across multiple contributions', () => {
    const body1 = schema('body1');
    const body2 = schema('body2');
    const query1 = schema('query1');
    const res200 = schema('res200');
    const res400 = schema('res400');
    const hdr1 = { description: 'first' };
    const hdr2 = { description: 'second' };
    const first = {
      summary: 'initial',
      acceptQuery: ['application/json', 'text/plain'],
      request: { body: body1, query: query1 },
      responses: { 200: res200 },
      responseDescriptions: { 200: 'ok' },
      responseHeaders: { 200: { 'x-one': hdr1 } },
    };
    const second = {
      summary: 'final',
      acceptQuery: ['text/plain', 'application/xml'],
      request: { body: body2 },
      responses: { 400: res400 },
      responseDescriptions: { 400: 'bad' },
      responseHeaders: { 200: { 'x-two': hdr2 }, 400: { 'x-err': hdr1 } },
    };

    const merged = mergeContributions([first, second]);

    expect(merged).toEqual({
      summary: 'final',
      acceptQuery: ['application/json', 'text/plain', 'application/xml'],
      request: { body: body2, query: query1 },
      responses: { 200: res200, 400: res400 },
      responseDescriptions: { 200: 'ok', 400: 'bad' },
      responseHeaders: {
        200: { 'x-one': hdr1, 'x-two': hdr2 },
        400: { 'x-err': hdr1 },
      },
    });
    expect(first.acceptQuery).toEqual(['application/json', 'text/plain']);
    expect(first.request).toEqual({ body: body1, query: query1 });
    expect(first.responses).toEqual({ 200: res200 });
    expect(first.responseDescriptions).toEqual({ 200: 'ok' });
    expect(first.responseHeaders).toEqual({ 200: { 'x-one': hdr1 } });
  });

  it('keeps an own __proto__ header entry without mutating prototype chain', () => {
    const protoEntry = { description: 'literal proto header' };
    const headerMap = JSON.parse('{"__proto__":{"description":"literal proto header"}}') as Record<
      string,
      { description?: string }
    >;

    const merged = mergeContributions([{ responseHeaders: { 200: headerMap } }]);
    const headers200 = merged?.responseHeaders?.[200];
    expect(headers200).toBeDefined();
    expect(Object.getPrototypeOf(headers200)).toBe(Object.prototype);
    expect(Object.hasOwn(headers200!, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(headers200!, '__proto__')?.value).toEqual(protoEntry);
  });
});

describe('copyRoutes skips duplicate child visits when multiple keys alias one node', () => {
  it('copies single-child chains and deduplicates aliased multi-child nodes', () => {
    const root = createNode('');
    const users = createNode('users');
    const profile = createNode('profile');
    profile.handlers.set('GET', {
      handler: noop,
      middleware: [],
      routePattern: '/users/profile',
      autoHead: false,
      routeId: 2,
      mountPrefix: undefined,
      mountOrdinal: undefined,
    });
    users.children.set('profile', profile);
    root.children.set('users', users);
    root.children.set('USERS', users);

    const added: { method: HttpMethod; path: string }[] = [];
    copyRoutes(root, '', [], [], (method, path) => {
      added.push({ method, path });
    });

    expect(added).toEqual([{ method: 'GET', path: '/users/profile' }]);
  });
});
