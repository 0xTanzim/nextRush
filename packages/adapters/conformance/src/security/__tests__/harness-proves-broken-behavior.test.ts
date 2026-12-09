import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';
import type { Application } from '@nextrush/core';
import { primarySecurityDrivers, securityScenario } from '..';
import { FORGED_FORWARDED_CHAINS, PATH_TARGET_VARIANTS } from '..';

describe.each(primarySecurityDrivers())('security harness proves broken behavior [$name]', (driver) => {
  it('SEC-01 (fixed): a client-forged leftmost X-Forwarded-For entry is no longer honored as ctx.ip', async () => {
    const results = await securityScenario(
      {
        path: '/',
        proxy: 1,
        directIp: '10.0.0.5',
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
  });

  it('SEC-01 (fixed): a rotating leftmost X-Forwarded-For value no longer changes ctx.ip per request', async () => {
    const first = await securityScenario(
      {
        path: '/',
        proxy: 1,
        directIp: '10.0.0.5',
        headers: FORGED_FORWARDED_CHAINS.rotatingLeftmost(1),
        configure: (app: Application) => {
          app.use((ctx) => {
            ctx.send(ctx.ip);
          });
        },
      },
      [driver]
    );
    const second = await securityScenario(
      {
        path: '/',
        proxy: 1,
        directIp: '10.0.0.5',
        headers: FORGED_FORWARDED_CHAINS.rotatingLeftmost(2),
        configure: (app: Application) => {
          app.use((ctx) => {
            ctx.send(ctx.ip);
          });
        },
      },
      [driver]
    );

    expect(first[0]!.result.text()).toBe(second[0]!.result.text());
  });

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

  it('SEC-02: a mixed-case request path dispatches to the lowercase-registered handler', async () => {
    const results = await securityScenario(
      {
        path: PATH_TARGET_VARIANTS.mixedCaseAdminUsers,
        configure: (app: Application) => {
          const admin = createRouter();
          admin.get('/admin/users', (ctx) => {
            ctx.send('handled');
          });
          app.route('/', admin);
        },
      },
      [driver]
    );

    const [{ result }] = [results[0]!];
    expect(result.status).toBe(200);
    expect(result.text()).toBe('handled');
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
