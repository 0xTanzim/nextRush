import { describe, expect, it } from 'vitest';
import { drivers } from '../drivers';
import { computeConformanceManifestHash, scenarioRecords } from '../scenario';
import {
  CONFORMANCE_MANIFEST_HASH,
  EXPECTED_CONFORMANCE_SCENARIO_IDS,
  defineRuntimeConformance,
} from '../suite';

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
    expect(EXPECTED_CONFORMANCE_SCENARIO_IDS.length).toBe(93);
    expect(CONFORMANCE_MANIFEST_HASH).toBe('fnv1a32:994e6f11');
    expect(computeConformanceManifestHash(EXPECTED_CONFORMANCE_SCENARIO_IDS)).toBe(
      'fnv1a32:994e6f11'
    );
  });
});
