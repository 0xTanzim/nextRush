import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';
import type { Application } from '@nextrush/core';
import { primarySecurityDrivers, securityScenario } from '..';
import { FORGED_FORWARDED_CHAINS, PATH_TARGET_VARIANTS } from '..';

describe.each(primarySecurityDrivers())('security harness proves broken behavior [$name]', (driver) => {
  it('4.12: an untrusted direct peer cannot use a CIDR-list trust to inject a forged IP via headers', async () => {
    if (driver.name === 'edge') return;

    const results = await securityScenario(
      {
        path: '/',
        proxy: ['10.0.0.0/8'],
        directIp: '198.51.100.200',
        headers: FORGED_FORWARDED_CHAINS.leftmostForged,
        configure: (app: Application) => {
          app.use((ctx) => {
            ctx.send(ctx.ip);
          });
        },
      },
      [driver]
    );

    const [{ result }] = [results[0]!];
    expect(result.text()).not.toBe('203.0.113.9');
    expect(result.text()).not.toBe('10.0.0.5');
  });

  it('SEC-02: a naive ctx.path.startsWith() guard never fires for a mixed-case request the router still dispatches', async () => {
    const results = await securityScenario(
      {
        path: PATH_TARGET_VARIANTS.mixedCaseAdminUsers,
        configure: (app: Application) => {
          let guardRan = false;
          app.use(async (ctx, next) => {
            if (ctx.path.startsWith('/admin')) {
              guardRan = true;
            }
            await next();
          });
          const admin = createRouter();
          admin.get('/admin/users', (ctx) => {
            ctx.send(guardRan ? 'guarded' : 'bypassed');
          });
          app.route('/', admin);
        },
      },
      [driver]
    );

    const [{ result }] = [results[0]!];
    expect(result.text()).toBe('bypassed');
  });
});
