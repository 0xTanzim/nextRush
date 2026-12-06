import { describe } from 'vitest';
import { drivers } from '../drivers';
import { defineRequestConformance } from '../suite';

describe.each(drivers)('conformance: request behaviors [$name]', (driver) => {
  defineRequestConformance(driver);
});
