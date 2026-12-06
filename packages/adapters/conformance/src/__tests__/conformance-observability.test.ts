import { describe } from 'vitest';
import { drivers } from '../drivers';
import { defineObservabilityConformance } from '../suite';

describe.each(drivers)('conformance: observability behaviors [$name]', (driver) => {
  defineObservabilityConformance(driver);
});
