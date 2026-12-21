import { FRAMEWORKS } from '../../catalog/frameworks.js';
import { SCENARIOS } from '../../catalog/scenarios.js';
import { UsageError } from '../core/cli-error.js';
import { logHeader, logResult, logStep } from '../core/logging.js';
import { METRIC_STATUS } from '../core/metric-status.js';
import { parseDuration } from '../core/time.js';
import { ohaDriver } from '../drivers/oha.js';
import { runtimeOf } from '../exec/runtimes.js';
import { buildUrl, runBenchmark } from './bench-exec.js';
import { runFrameworkSession } from './measure-session.js';
import { connectionsForScenario } from './scenario-connections.js';

export const DEFAULT_SWEEP_PCTS = Object.freeze([25, 50, 75, 90]);

export function parseRatesList(raw) {
  if (raw === undefined || raw === null || raw === '') return [...DEFAULT_SWEEP_PCTS];
  const parts = String(raw)
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) return [...DEFAULT_SWEEP_PCTS];

  const values = parts.map((part) => {
    if (!/^[1-9]\d*$/.test(part)) {
      throw new UsageError(`invalid --rates entry: "${part}" (expected positive integers)`, {
        code: 'E_INVALID_RATES',
        fix: 'Pass comma-separated integers, e.g. --rates 25,50,75,90 (pct) or --rates 10000,25000,50000 (RPS).',
      });
    }
    return Number(part);
  });
  return [...new Set(values)].sort((a, b) => a - b);
}

export function resolveOfferedRates(peakRps, rates) {
  return rates.map((value) => {
    if (value <= 100 && peakRps > 0) {
      return Math.max(100, Math.round((peakRps * value) / 100));
    }
    return value;
  });
}

export async function runRateSweepPass({
  frameworkIds,
  scenarios,
  allResults,
  connections,
  profile,
  duration = '15s',
  pinCores,
  clientPinCores,
  clientThreads,
  port,
  runId,
  rates,
}) {
  if (!ohaDriver.isAvailable()) {
    throw new UsageError('--rate-sweep requires oha for coordinated-omission-free open-loop pacing', {
      code: 'E_RATE_NEEDS_OHA',
      fix: 'Install oha (cargo install oha) and re-run.',
    });
  }

  logHeader('Optional Pass: Open-Loop Latency vs RPS (--rate-sweep)');
  const sweepScenarios = scenarios;
  const rows = [];
  const primaryConn = connections[connections.length - 1] ?? 64;
  const stepSec = Math.max(5, parseDuration(duration));
  const stepDuration = `${stepSec}s`;

  for (const frameworkId of frameworkIds) {
    const fw = FRAMEWORKS[frameworkId];
    if (!fw || allResults[frameworkId]?.error) continue;
    await runFrameworkSession(
      'oha',
      fw,
      { port, profile, pinCores, clientPinCores, traceGc: false, runId },
      {},
      async () => {
        for (const scenario of sweepScenarios) {
          const scConn = connectionsForScenario(scenario, [primaryConn]);
          const conn = scConn[scConn.length - 1] ?? primaryConn;
          const peakRps = allResults[frameworkId]?.scenarios?.[scenario.id]?.concurrencyResults?.[conn]?.stats?.mean ?? 0;
          const offeredRates = resolveOfferedRates(peakRps, rates);
          const url = buildUrl(scenario, port);
          for (const offeredRps of offeredRates) {
            logStep(`${fw.name} · ${scenario.id} @ ${offeredRps} rps`);
            const res = await ohaDriver.run({
              url,
              connections: conn,
              threads: clientThreads,
              duration: stepDuration,
              scenario,
              pinCores: clientPinCores,
              runId,
              rate: offeredRps,
            });
            const isValid = res.distributionIntegrity?.valid === true && (res.errors?.total ?? null) === 0;
            const invalidReason = isValid
              ? null
              : res.distributionIntegrity?.valid !== true
                ? 'invalid_distribution'
                : (res.errors?.total ?? null) === null
                  ? 'missing_error_counts'
                  : `transport_errors(${res.errors.total})`;
            rows.push({
              frameworkId,
              framework: fw.name,
              scenarioId: scenario.id,
              offeredRps,
              achievedRps: typeof res.rps === 'number' && Number.isFinite(res.rps) ? Math.round(res.rps) : null,
              goodputRps: res.rates?.goodputRps?.value ?? null,
              goodputStatus: res.rates?.goodputRps?.status ?? METRIC_STATUS.UNAVAILABLE,
              goodputError: res.rates?.goodputRps?.error ?? null,
              latencyBasis: res.latencyBasis ?? 'scheduled_start_corrected',
              actualObservedLatency: res.actualObservedLatency ?? null,
              scheduledStartToCompletionLatency: res.scheduledStartToCompletionLatency ?? null,
              scheduleShortfallPct: res.rates?.scheduleShortfallPct ?? null,
              completionGapPct: res.rates?.completionGapPct ?? null,
              rateDropPct: res.rates?.rateDropPct ?? null,
              p50: res.latency?.p50 || 'N/A',
              p95: res.latency?.p95 || 'N/A',
              p99: res.latency?.p99 || 'N/A',
              p999: res.latency?.p999 || 'N/A',
              nonOk: typeof res.errors?.nonOk === 'number' ? res.errors.nonOk : null,
              timeout: typeof res.errors?.timeout === 'number' ? res.errors.timeout : null,
              errorsTotal: typeof res.errors?.total === 'number' ? res.errors.total : null,
              distributionIntegrity: res.distributionIntegrity ?? null,
              valid: isValid,
              invalidReason,
            });
            logResult('  p99', res.latency?.p99 || 'N/A', `(p99.9 ${res.latency?.p999 || 'N/A'})`);
          }
        }
      },
      { warnOnStarved: false, cleanupScripts: true }
    );
  }
  return rows;
}

export function normalizeGcPassRow({
  frameworkId,
  framework,
  runtime,
  scenarioId,
  connections,
  gc,
  rssPeak,
}) {
  if (runtime !== 'node') {
    return {
      frameworkId,
      framework,
      runtime,
      scenarioId,
      connections,
      gcStatus: METRIC_STATUS.UNSUPPORTED,
      count: null,
      scavenges: null,
      markCompacts: null,
      totalPauseMs: null,
      avgPauseMs: null,
      maxPauseMs: null,
      rssPeak: rssPeak || null,
    };
  }
  const hasGc = gc !== null && gc !== undefined && typeof gc.count === 'number' && Number.isFinite(gc.count);
  return {
    frameworkId,
    framework,
    runtime,
    scenarioId,
    connections,
    gcStatus: hasGc ? METRIC_STATUS.MEASURED : METRIC_STATUS.UNAVAILABLE,
    count: hasGc ? (gc.count ?? 0) : null,
    scavenges: hasGc ? (gc.scavenges ?? 0) : null,
    markCompacts: hasGc ? (gc.markCompacts ?? 0) : null,
    totalPauseMs: hasGc ? (gc.totalPauseMs ?? 0) : null,
    avgPauseMs: hasGc ? (gc.avgPauseMs ?? null) : null,
    maxPauseMs: hasGc ? (gc.maxPauseMs ?? 0) : null,
    rssPeak: rssPeak || null,
  };
}

export async function runGcSaturationPass({
  frameworkIds,
  scenarios,
  connections,
  profile,
  duration = '20s',
  pinCores,
  clientPinCores,
  clientThreads,
  port,
  runId,
  toolName,
}) {
  const targets = frameworkIds.filter((id) => Boolean(FRAMEWORKS[id]));
  if (targets.length === 0) return [];

  logHeader('Optional Pass: GC & Memory Saturation (--gc-pass)');
  const primaryScenario = scenarios[0] ?? SCENARIOS[0];
  const scConns = connectionsForScenario(primaryScenario, connections);
  const conn = scConns[scConns.length - 1] ?? connections[connections.length - 1] ?? 64;
  const passDuration = `${Math.max(5, parseDuration(duration))}s`;
  const url = buildUrl(primaryScenario, port);
  const rows = [];

  for (const frameworkId of targets) {
    const fw = FRAMEWORKS[frameworkId];
    const rt = runtimeOf(fw);
    const holder = {};
    await runFrameworkSession(
      toolName,
      fw,
      { port, profile, pinCores, clientPinCores, traceGc: rt === 'node', runId },
      holder,
      async () => {
        logStep(`Measuring GC/RSS saturation for ${fw.name} (${primaryScenario.id} @ ${conn}c, ${passDuration})`);
        await runBenchmark(toolName, {
          url,
          connections: conn,
          threads: clientThreads,
          duration: passDuration,
          scenario: primaryScenario,
          clientPinCores,
          runId,
        });
      },
      { warnOnStarved: false, cleanupScripts: true }
    );

    const row = normalizeGcPassRow({
      frameworkId,
      framework: fw.name,
      runtime: rt,
      scenarioId: primaryScenario.id,
      connections: conn,
      gc: rt === 'node' ? holder.gc ?? null : null,
      rssPeak: holder.memory?.rssPeak ?? null,
    });
    rows.push(row);
    logResult(
      `  ${fw.name}`,
      rt === 'node'
        ? `${row.count ?? 'n/a'} GC events`
        : `RSS peak ${row.rssPeak ?? '—'} (GC unsupported on ${rt})`,
      rt === 'node'
        ? `${row.totalPauseMs ?? 'n/a'}ms total / ${row.maxPauseMs ?? 'n/a'}ms max`
        : '(JSC runtime)'
    );
  }
  return rows;
}
