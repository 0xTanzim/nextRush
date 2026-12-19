/**
 * Reusable cross-adapter conformance suite (testing tier — task group 11.1).
 *
 * Scenario bodies live under `./scenarios/` and are composed here.
 *
 * @packageDocumentation
 */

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

/**
 * The full cross-adapter conformance suite for one driver — request + response
 * + runtime behaviors. External adapter authors wrap this in a `describe`.
 *
 * Pass `options` to run the same scenarios against a different body-parser
 * configuration (e.g. `{ bodyParser: { lazy: true } }`); omitting it keeps the
 * suite on the default eager parser.
 */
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
