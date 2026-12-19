import { describe, expect, it } from 'vitest';
import { drivers } from '../drivers';
import { scenarioRecords } from '../scenario';
import { defineRuntimeConformance } from '../suite';

describe.each(drivers)('conformance: runtime behaviors [$name]', (driver) => {
  defineRuntimeConformance(driver);

  it('#18/#14 built-in teardown model: edge/serverless/nextjs have no server lifetime', () => {
    const hasServerLifetime =
      driver.name !== 'edge' && driver.name !== 'serverless' && driver.name !== 'nextjs';
    expect(driver.teardownOnShutdown).toBe(hasServerLifetime);
  });

  it('records every non-socket-required scenario as satisfied in the ledger', () => {
    const records = scenarioRecords().filter((r) => r.driver === driver.name);
    expect(records.length).toBeGreaterThan(0);
    expect(records.filter((r) => !r.socketRequired).every((r) => r.satisfied)).toBe(true);
  });
});
