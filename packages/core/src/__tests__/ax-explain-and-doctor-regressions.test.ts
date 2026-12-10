import { describe, expect, it } from 'vitest';
import { errorHandler } from '@nextrush/errors';
import { INSPECT_PROVIDER } from '@nextrush/types';
import type { Routable } from '../application-types';
import { createApp } from '../index';
import { doctor, explain } from '../ax';

function createInspectableRouter(routes: readonly { method: string; path: string }[]): Routable {
  return {
    routes: () => async (_ctx, next) => {
      await next();
    },
    [INSPECT_PROVIDER]: () => ({
      routes: routes.map((r) => ({ method: r.method, path: r.path, state: 'declared' as const })),
    }),
  } as Routable;
}

describe('core/ax explain() and doctor() regressions', () => {
  it('detects DOUBLE_PREFIX_SUSPECT when a router repeats its mount prefix', () => {
    const app = createApp();
    const users = createInspectableRouter([{ method: 'GET', path: '/users/list' }]);
    app.route('/users', users);

    const report = explain(app, 'GET', '/users/list');
    expect(report.matched).toBe(false);
    expect(report.reason).toBe('DOUBLE_PREFIX_SUSPECT');
    expect(report.candidates).toContain('GET /users/users/list');
  });

  it('detects PREFIX_NOT_MOUNTED when the caller omits the mount prefix', () => {
    const app = createApp();
    const users = createInspectableRouter([{ method: 'GET', path: '/profile' }]);
    app.route('/api/v1', users);

    const report = explain(app, 'GET', '/profile');
    expect(report.matched).toBe(false);
    expect(report.reason).toBe('PREFIX_NOT_MOUNTED');
    expect(report.candidates).toContain('GET /api/v1/profile');
  });

  it('flags ERROR_HANDLER_AFTER_ROUTES when errorHandler() is registered after app.route()', () => {
    const api = createInspectableRouter([{ method: 'GET', path: '/ping' }]);

    const badApp = createApp();
    badApp.route('/api', api);
    badApp.use(errorHandler());

    const badDoctor = doctor(badApp);
    expect(badDoctor.status).toBe('degraded');
    expect(badDoctor.checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES')).toBe(true);

    const goodApp = createApp();
    goodApp.use(errorHandler());
    goodApp.route('/api', api);

    const goodDoctor = doctor(goodApp);
    expect(goodDoctor.checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES')).toBe(false);
  });
});
