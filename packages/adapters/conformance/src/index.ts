/**
 * @nextrush/adapter-conformance — testing-tier entrypoint (task group 11.1).
 *
 * **Testing/dev tier, NOT the frozen runtime API.** External adapter authors
 * import from here to certify a new adapter against the SAME cross-adapter
 * behavioral suite the built-in adapters pass:
 *
 * ```ts
 * import { describe } from 'vitest';
 * import { defineConformanceSuite, type ConformanceDriver } from '@nextrush/adapter-conformance';
 *
 * const myDriver: ConformanceDriver = { name: 'my-runtime', ... };
 * describe('my-adapter conformance', () => defineConformanceSuite(myDriver));
 * ```
 *
 * Implement a {@link ConformanceDriver} for your adapter (drive its real handler,
 * normalize the result), then run `defineConformanceSuite(driver)`. Behaviors
 * that legitimately cannot match are encoded as capability flags on the driver
 * (e.g. `handlerTimeout504`, `teardownOnShutdown`, `transportAbortFiresSignal`),
 * never skipped.
 *
 * @packageDocumentation
 * @module @nextrush/adapter-conformance
 */

export type {
  ConformanceDriver,
  Configure,
  DispatchInit,
  DispatchResult,
} from './drivers/types';

export {
  defineConformanceSuite,
  defineCookieConformance,
  defineObservabilityConformance,
  defineRequestConformance,
  defineResponseConformance,
  defineRuntimeConformance,
  type ConformanceSuiteOptions,
} from './suite';

// Scenario proof-level ledger: which assertion was proven over a real socket, on
// the real runtime, simulated, or not proven at all.
export {
  SOCKET_UNSATISFIED_REASON,
  createScenarioLedger,
  proofLevelOf,
  registerScenario,
  scenarioRecords,
  scenarioReport,
  type ScenarioLedger,
  type ScenarioOptions,
  type ScenarioRecord,
  type ScenarioRegistrar,
} from './scenario';
export type { RuntimeFidelity, Transport } from './drivers/types';

export { drivers } from './drivers';
export { buildConformanceApp } from './drivers/app-shape';
export {
  FEATURES,
  certInputs,
  coverageOf,
  featureSupport,
  renderCertificationMarkdown,
  type CertInput,
  type Feature,
  type Support,
} from './certification';

export {
  CLIENT_IP_FIXTURES,
  DOT_SEGMENT_PATHS,
  FORGED_FORWARDED_CHAINS,
  MALFORMED_HEADERS,
  PATH_TARGET_VARIANTS,
  PRIMARY_SECURITY_ADAPTERS,
  primarySecurityDrivers,
  securityScenario,
  securityScenarioMap,
  type PrimarySecurityAdapter,
  type SecurityScenarioInit,
  type SecurityScenarioResult,
} from './security';
