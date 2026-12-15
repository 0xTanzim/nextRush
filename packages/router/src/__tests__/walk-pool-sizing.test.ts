import type { RouteHandler } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';

const noop: RouteHandler = async () => {};

describe('walk pool sizing follows registered route depth', () => {
  it('matches correctly after a deeper route is registered later, growing the pool', () => {
    const router = createRouter();
    router.get('/users/:id', noop);
    expect(router.match('GET', '/users/1')?.params).toEqual({ id: '1' });

    router.get('/orgs/:o/teams/:t/members/:m/roles/:r', noop);
    const deep = router.match('GET', '/orgs/1/teams/2/members/3/roles/4');
    expect(deep?.params).toEqual({ o: '1', t: '2', m: '3', r: '4' });

    expect(router.match('GET', '/users/2')?.params).toEqual({ id: '2' });
  });

  it('reset() clears pooled state so a shallower re-registration still matches correctly', () => {
    const router = createRouter();
    router.get('/orgs/:o/teams/:t/members/:m', noop);
    expect(router.match('GET', '/orgs/1/teams/2/members/3')?.params).toEqual({
      o: '1',
      t: '2',
      m: '3',
    });

    router.reset();
    router.get('/x/:id', noop);
    expect(router.match('GET', '/x/9')?.params).toEqual({ id: '9' });
  });
});
