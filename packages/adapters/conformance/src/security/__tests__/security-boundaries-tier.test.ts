import { describe, expect, it } from 'vitest';
import type { Application } from '@nextrush/core';
import { primarySecurityDrivers, securityScenario } from '..';
import { FORGED_FORWARDED_CHAINS, MALFORMED_HEADERS } from '..';
import type { SecurityScenarioResult } from '..';

function single(results: readonly SecurityScenarioResult[]): SecurityScenarioResult {
  const [first] = results;
  if (!first) {
    throw new Error('securityScenario() with a single driver returned no results');
  }
  return first;
}

describe.each(primarySecurityDrivers())(
  'security-boundaries conformance tier [$name]',
  (driver) => {
    it('a header write rejected by assertHeaderSafe fails the SAME way on every adapter (task 7.11 — closes the deferred gap)', async () => {
      const results = await securityScenario(
        {
          path: '/',
          configure: (app: Application) => {
            app.use((ctx) => {
              let errorName = 'no-throw';
              try {
                ctx.set('X-Custom', MALFORMED_HEADERS.valueWithCr['x-custom']);
              } catch (err) {
                errorName = err instanceof Error ? err.constructor.name : String(err);
              }
              ctx.send(errorName);
            });
          },
        },
        [driver]
      );

      const { result } = single(results);
      expect(result.text()).toBe('HeaderValidationError');
    });

    it('a header name rejected by assertHeaderSafe fails the SAME way on every adapter', async () => {
      const results = await securityScenario(
        {
          path: '/',
          configure: (app: Application) => {
            app.use((ctx) => {
              let errorName = 'no-throw';
              try {
                ctx.set('bad name', 'x');
              } catch (err) {
                errorName = err instanceof Error ? err.constructor.name : String(err);
              }
              ctx.send(errorName);
            });
          },
        },
        [driver]
      );

      const { result } = single(results);
      expect(result.text()).toBe('HeaderValidationError');
    });

    it('a forged X-Forwarded-For chain never surfaces as ctx.ip under trusted-hop resolution, on every adapter', async () => {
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

      const { result } = single(results);
      expect(result.text()).not.toBe('203.0.113.9');
    });

    it('a vendor header (cf-connecting-ip) alongside XFF never overrides trusted-hop resolution on a non-edge adapter', async () => {
      if (driver.name === 'edge') return;

      const results = await securityScenario(
        {
          path: '/',
          proxy: 1,
          directIp: '10.0.0.5',
          headers: FORGED_FORWARDED_CHAINS.cloudflarePlusXff,
          configure: (app: Application) => {
            app.use((ctx) => {
              ctx.send(ctx.ip);
            });
          },
        },
        [driver]
      );

      const { result } = single(results);
      expect(result.text()).not.toBe('198.51.100.7');
      expect(result.text()).not.toBe('203.0.113.9');
    });
  }
);
