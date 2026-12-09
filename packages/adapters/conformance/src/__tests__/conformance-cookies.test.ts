import { describe } from 'vitest';
import { drivers } from '../drivers';
import { defineCookieConformance } from '../suite';

describe.each(drivers)('conformance: cookie behaviors [$name]', (driver) => {
  defineCookieConformance(driver);
});
