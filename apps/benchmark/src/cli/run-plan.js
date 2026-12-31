import { DEFAULT_FRAMEWORKS, FRAMEWORKS } from '../../catalog/frameworks.js';
import { DEFAULT_PROFILE, PROFILES } from '../../catalog/profiles.js';
import { SCENARIOS, SUITE_ALL, scenariosInSuite, suiteNames } from '../../catalog/scenarios.js';
import { describeEstimate, estimateRuntime, resolvePerfConfig, resolveTimingOverrides } from './benchmark-config.js';
import { unknownNameMessage } from '../core/args.js';
import { CliError, UsageError } from '../core/cli-error.js';
import { selectFrameworkIds } from './framework-selection.js';
import { RUN_OPTIONS } from './run-cli.js';
import {
  PUBLISH_DEFAULT_PROFILE,
  assertPublishInvocation,
  invocationBlockers,
  publishBlockers,
} from '../gates/publish-mode.js';
import { analyzePositionBalance } from '../gates/publishable.js';
import {
  parseConnectionsOverride,
  parseDurationOverride,
  parseRateOverride,
  parseRunsOverride,
  resolveToolName,
} from './run-options.js';
import { parseRatesList } from '../measure/optional-passes.js';
import { selectQuietestDisjointPins } from '../measure/cpu-busy.js';
import { EXIT } from '../core/exit-codes.js';
import { loadModelFor } from '../measure/load-model.js';
import { DRIVER_REGISTRY, driverCapabilities, driverIds, selectDefaultDriverId } from '../drivers/index.js';
import { DEFAULT_POLICY_CONFIG, EVIDENCE_TIERS, PLACEMENT_STRENGTH, POLICY_VERSION, RUN_MODES } from '../core/policy.js';
import { probeCgroupCapabilities } from '../exec/cgroup-v2.js';
import { allocateDisjointPins, hasTaskset, pinsSharePhysicalCore } from '../exec/system.js';

export const PLAN_SCHEMA_VERSION = 'nextrush-benchmark-plan/v2';

export function driverInstalled(id) {
  return DRIVER_REGISTRY[id].isAvailable();
}

export function resolvePinning(args, { platform = process.platform, env = process.env } = {}) {
  let pinCores = typeof args.pin === 'string' ? args.pin : null;
  let clientPinCores = typeof args['client-pin'] === 'string' ? args['client-pin'] : null;
  const isTwoMachineClient = Boolean(env?.REMOTE_AGENT_URL?.trim());
  if (!isTwoMachineClient && args['no-pin'] !== true && !pinCores && !clientPinCores && platform === 'linux' && hasTaskset()) {
    const autoPins = allocateDisjointPins();
    pinCores = autoPins.serverPin;
    clientPinCores = autoPins.clientPin;
  }
  const sharesPhysicalCore = Boolean(pinCores && clientPinCores && pinsSharePhysicalCore(pinCores, clientPinCores));
  return { pinCores, clientPinCores, sharesPhysicalCore };
}

export async function resolvePinningAsync(args, { platform = process.platform, sampleMs = 500, env = process.env } = {}) {
  let pinCores = typeof args.pin === 'string' ? args.pin : null;
  let clientPinCores = typeof args['client-pin'] === 'string' ? args['client-pin'] : null;
  let coreBusySnapshot = null;
  const isTwoMachineClient = Boolean(env?.REMOTE_AGENT_URL?.trim());
  if (!isTwoMachineClient && args['no-pin'] !== true && !pinCores && !clientPinCores && platform === 'linux' && hasTaskset()) {
    const autoPins = await selectQuietestDisjointPins({ sampleMs });
    pinCores = autoPins.serverPin;
    clientPinCores = autoPins.clientPin;
    coreBusySnapshot = autoPins.coreBusySnapshot;
  }
  const sharesPhysicalCore = Boolean(pinCores && clientPinCores && pinsSharePhysicalCore(pinCores, clientPinCores));
  return { pinCores, clientPinCores, sharesPhysicalCore, coreBusySnapshot };
}

export function resolveRunInvocation(args, { driverAvailable = driverInstalled } = {}) {
  const publish = args.publish === true;
  const profileName = args.profile || (publish ? PUBLISH_DEFAULT_PROFILE : DEFAULT_PROFILE);
  const baseProfile = PROFILES[profileName];
  if (!baseProfile) {
    throw new UsageError(unknownNameMessage('profile', profileName, Object.keys(PROFILES)), {
      code: 'E_UNKNOWN_PROFILE',
      fix: `Use one of: ${Object.keys(PROFILES).join(', ')}.`,
    });
  }
  if (publish) assertPublishInvocation(args, { profileName, baseProfile, options: RUN_OPTIONS });

  const profile = resolveTimingOverrides(baseProfile, args);
  const perfConfig = resolvePerfConfig(args);

  const requestedTool = args.tool;
  const wantsOpenLoop = Boolean(args.rate) || args['rate-sweep'] === true;
  let toolName;
  try {
    toolName = resolveToolName(requestedTool, () => {
      if (wantsOpenLoop) {
        const openLoop = driverIds().filter((id) => driverCapabilities(id).openLoop);
        const available = openLoop.find((id) => driverAvailable(id));
        if (available) return available;
        if (args.plan === true) return openLoop[0] ?? 'oha';
        throw new UsageError(`--rate/--rate-sweep needs an open-loop driver (${openLoop.join(', ') || 'none registered'}), but none is installed`, {
          code: 'E_RATE_NEEDS_OHA',
          fix: `Install ${openLoop[0] ?? 'oha'} and re-run.`,
        });
      }
      return selectDefaultDriverId(driverAvailable);
    });
  } catch (err) {
    if (!requestedTool && /No load driver is eligible/.test(err?.message || '')) {
      if (args.plan === true) {
        toolName = wantsOpenLoop ? 'oha' : 'wrk';
      } else {
        throw new CliError({
          code: publish ? 'E_PUBLISH_TOOL' : 'E_TOOL_MISSING',
          message: 'no default load driver (wrk or oha) is installed',
          fix: 'Install wrk (apt/dnf/brew install wrk) or oha (cargo install oha).',
          exitCode: EXIT.MISSING_TOOL,
        });
      }
    } else {
      throw err;
    }
  }
  const connectionsOverride = parseConnectionsOverride(args.connections);
  const durationOverride = parseDurationOverride(args);
  const runsOverride = parseRunsOverride(args.runs);
  const rate = parseRateOverride(args.rate);
  const rateSweep = args['rate-sweep'] === true;
  const sweepRates = parseRatesList(args.rates);
  const gcPass = args['gc-pass'] === true;
  if (rate && !driverCapabilities(toolName).openLoop) {
    const openLoop = driverIds().filter((id) => driverCapabilities(id).openLoop);
    const names = openLoop.join(', ') || 'none registered';
    throw new UsageError(`--rate needs an open-loop driver (${names}), but the load tool is ${toolName}`, {
      code: 'E_RATE_NEEDS_OHA',
      fix: `Add --tool ${openLoop[0] ?? 'oha'}: only an open-loop driver can pace requests and correct latency for coordinated omission.`,
    });
  }

  const frameworkIds = selectFrameworkIds({
    args,
    comparison: baseProfile.comparison === true,
    frameworks: FRAMEWORKS,
    defaultFrameworks: DEFAULT_FRAMEWORKS,
  });

  const suiteMode = typeof args.suite === 'string' ? args.suite : null;
  if (suiteMode !== null && !suiteNames().includes(suiteMode)) {
    const names = suiteNames();
    throw new UsageError(unknownNameMessage('suite', suiteMode, names), {
      code: 'E_UNKNOWN_SUITE',
      fix: `Use one of: ${names.join(', ')}.`,
    });
  }
  let scenarios;
  if (args.scenario) {
    const found = SCENARIOS.find((s) => s.id === args.scenario);
    if (!found) {
      throw new UsageError(unknownNameMessage('scenario', args.scenario, SCENARIOS.map((s) => s.id)), {
        code: 'E_UNKNOWN_SCENARIO',
        fix: 'Run --describe and pick an id from suites.all.',
      });
    }
    scenarios = [found];
  } else if (suiteMode !== null) {
    scenarios = scenariosInSuite(suiteMode);
  } else if (profileName === 'quick') {
    scenarios = scenariosInSuite('quick');
  } else {
    scenarios = scenariosInSuite(SUITE_ALL);
  }

  const connections = connectionsOverride || profile.connections;
  const duration = durationOverride || profile.duration;
  const runs = runsOverride || profile.runs;
  const rotated = frameworkIds.length > 1 && runs > 1 && (args.rotate === true || profile.publishable);

  return {
    publish,
    profileName,
    baseProfile,
    profile,
    perfConfig,
    requestedTool,
    toolName,
    connections,
    duration,
    runsOverride,
    rate,
    rateSweep,
    sweepRates,
    gcPass,
    baseRuns: runs,
    runs,
    rotated,
    frameworkIds,
    scenarios,
    suiteMode,
  };
}

export function buildRunPlan(invocation, { args, pins, environmentStart, buildFreshness }) {
  const { profileName, baseProfile, profile, scenarios, connections, frameworkIds, runs, rotated, toolName } = invocation;
  const positionBalance = analyzePositionBalance({ frameworkIds, runs });
  const blockers = [
    ...invocationBlockers({ ...args, publish: true }, { profileName, baseProfile, options: RUN_OPTIONS }),
    ...publishBlockers({ toolName, buildFreshness, environmentStart }),
  ];
  if (frameworkIds.length > 1 && !positionBalance.balanced) {
    blockers.push({
      code: 'E_PUBLISH_UNBALANCED_POSITIONS',
      message: positionBalance.reason,
      fix: `Pass --runs <multiple of ${frameworkIds.length}> for exact position balance, or drop --publish for an exploratory run.`,
      exitCode: EXIT.USAGE,
    });
  }
  const parityCheck = args['no-validate'] !== true && frameworkIds.length > 1;
  const estimate = describeEstimate(
    estimateRuntime({
      effectiveProfile: { ...profile, duration: invocation.duration },
      scenarios,
      connections,
      frameworkCount: frameworkIds.length,
      runs,
      rotated,
      parity: parityCheck,
      rateSweep: invocation.rateSweep,
      sweepRatesCount: invocation.sweepRates.length,
      gcPass: invocation.gcPass,
    })
  );
  const requested = invocation.publish;
  const wouldExit = requested && blockers.length > 0 ? blockers[0].exitCode : EXIT.PASS;

  const mode = typeof args.mode === 'string' ? args.mode : requested ? RUN_MODES.CONTROLLED : RUN_MODES.DEVELOPER;
  const cgroupCapabilities = probeCgroupCapabilities();
  const placementStrengthExpected =
    cgroupCapabilities.cgroupV2Mounted && cgroupCapabilities.systemdRunAvailable && args.cgroup !== 'off'
      ? cgroupCapabilities.cpusetDelegated
        ? PLACEMENT_STRENGTH.ISOLATED_VERIFIED
        : PLACEMENT_STRENGTH.CGROUP_CONTAINED
      : pins.pinCores
        ? PLACEMENT_STRENGTH.AFFINITY_ONLY
        : PLACEMENT_STRENGTH.UNVERIFIED;

  return {
    mode,
    policyVersion: POLICY_VERSION,
    expectedEvidenceTier: mode === RUN_MODES.CONTROLLED ? EVIDENCE_TIERS.PUBLISHABLE : EVIDENCE_TIERS.DIAGNOSTIC_ONLY,
    profile: profileName,
    profilePublishable: baseProfile.publishable === true,
    tool: toolName,
    loadModel: loadModelFor(toolName, invocation.rate),
    duration: invocation.duration,
    warmupDuration: profile.warmupDuration,
    scenarioWarmupDuration: profile.scenarioWarmupDuration,
    connections,
    runs,
    suite: invocation.suiteMode,
    scenarios: scenarios.map((scenario) => scenario.id),
    frameworks: frameworkIds,
    positionControl: rotated ? 'rotated' : args.shuffle === true ? 'shuffled' : 'fixed',
    positionBalance,
    parityCheck,
    pinning: { server: pins.pinCores, client: pins.clientPinCores, enforcement: 'planned_not_enforced' },
    placementStrengthExpected,
    cgroupCapabilities: {
      cgroupV2Mounted: cgroupCapabilities.cgroupV2Mounted,
      systemdRunAvailable: cgroupCapabilities.systemdRunAvailable,
      delegatedControllers: cgroupCapabilities.delegatedControllers,
      cpusetDelegated: cgroupCapabilities.cpusetDelegated,
    },
    cgroupWeights: mode === RUN_MODES.DEVELOPER ? DEFAULT_POLICY_CONFIG.developer.cgroupWeights : DEFAULT_POLICY_CONFIG.controlled.cgroupWeights,
    yieldPolicy: mode === RUN_MODES.DEVELOPER ? DEFAULT_POLICY_CONFIG.developer.yield : DEFAULT_POLICY_CONFIG.controlled.invalidate,
    recoveryCommand: 'node scripts/run.js --recover',
    perf: invocation.perfConfig.enabled,
    rateSweep: invocation.rateSweep,
    sweepRates: invocation.rateSweep ? invocation.sweepRates : null,
    gcPass: invocation.gcPass,
    estimatedMinutes: estimate.totalMinutes,
    estimate,
    publish: { requested, eligible: blockers.length === 0, blockers, wouldExit },
  };
}
