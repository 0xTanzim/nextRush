import type { RouteHandler } from '@nextrush/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, Router } from '../router';

const h = (): RouteHandler => vi.fn();

describe('Router audit', () => {
  let router: Router;
  beforeEach(() => {
    router = createRouter();
  });

  it('CHARACTERIZATION: brace syntax /users/{id} is a LITERAL static segment (not a param)', () => {
    router.get('/users/{id}', h());
    expect(router.match('GET', '/users/{id}')).not.toBeNull();
    expect(router.match('GET', '/users/{id}')?.params).toEqual({});
    expect(router.match('GET', '/users/42')).toBeNull();
  });

  it('throws a clear TypeError for a non-string path', () => {
    expect(() => router.get(null as unknown as string, h())).toThrow(TypeError);
    expect(() => router.get(undefined as unknown as string, h())).toThrow(TypeError);
    expect(() => router.get(123 as unknown as string, h())).toThrow(TypeError);
  });

  it('requires at least one handler', () => {
    expect(() => router.get('/no-handler')).toThrow(/at least one handler/i);
  });
});
