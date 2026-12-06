import { describe } from 'vitest';
import { drivers } from '../drivers';
import { defineResponseConformance } from '../suite';

describe.each(drivers)('conformance: response behaviors [$name]', (driver) => {
  defineResponseConformance(driver);
});
