export type { ConformanceSuiteOptions } from './scenarios/shared';
export { defineRequestConformance } from './scenarios/request';
export { defineResponseConformance } from './scenarios/response';
export { defineRuntimeConformance } from './scenarios/streaming';
export { defineCookieConformance } from './scenarios/security';
export { defineObservabilityConformance } from './scenarios/telemetry';

import type { ConformanceDriver } from './drivers/types';
import type { ConformanceSuiteOptions } from './scenarios/shared';
import { defineRequestConformance } from './scenarios/request';
import { defineResponseConformance } from './scenarios/response';
import { defineRuntimeConformance } from './scenarios/streaming';
import { defineCookieConformance } from './scenarios/security';
import { defineObservabilityConformance } from './scenarios/telemetry';

export const EXPECTED_CONFORMANCE_SCENARIO_COUNT = 93;

export function defineConformanceSuite(
  driver: ConformanceDriver,
  options?: ConformanceSuiteOptions
): void {
  defineRequestConformance(driver, options);
  defineResponseConformance(driver, options);
  defineRuntimeConformance(driver);
  defineCookieConformance(driver);
  defineObservabilityConformance(driver);
}
