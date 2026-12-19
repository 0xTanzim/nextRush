export type {
  ConformanceDriver,
  Configure,
  DispatchInit,
  DispatchResult,
} from './drivers/types';

export {
  EXPECTED_CONFORMANCE_SCENARIO_COUNT,
  defineConformanceSuite,
  defineCookieConformance,
  defineObservabilityConformance,
  defineRequestConformance,
  defineResponseConformance,
  defineRuntimeConformance,
  type ConformanceSuiteOptions,
} from './suite';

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
  DOT_SEGMENT_PATHS,
  FORGED_FORWARDED_CHAINS,
  MALFORMED_HEADERS,
  PATH_TARGET_VARIANTS,
  PRIMARY_SECURITY_ADAPTERS,
  primarySecurityDrivers,
  securityScenario,
  type PrimarySecurityAdapter,
  type SecurityScenarioInit,
  type SecurityScenarioResult,
} from './security';
