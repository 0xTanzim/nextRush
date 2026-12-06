import { describe, expect, it } from 'vitest';
import { drivers } from '../drivers';
import { defineRuntimeConformance } from '../suite';

describe.each(drivers)('conformance: runtime behaviors [$name]', (driver) => {
  defineRuntimeConformance(driver);

  it('#18/#14 built-in teardown model: edge/serverless/nextjs have no server lifetime', () => {
    const hasServerLifetime =
      driver.name !== 'edge' && driver.name !== 'serverless' && driver.name !== 'nextjs';
    expect(driver.teardownOnShutdown).toBe(hasServerLifetime);
  });
});
