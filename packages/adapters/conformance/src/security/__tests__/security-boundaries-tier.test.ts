import { describe, expect, it } from 'vitest';
import type { Application } from '@nextrush/core';
import { primarySecurityDrivers, securityScenario } from '..';
import { MALFORMED_HEADERS } from '..';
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
  }
);
