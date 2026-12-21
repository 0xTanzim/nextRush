import { LISTEN_HOST } from '../../catalog/constants.js';
import { hasBinary } from '../../src/core/binary.js';
import { parseDuration } from '../../src/core/time.js';
import { hasOha, planRefinedRateSweep, refineKneeMidpoint } from '../../src/drivers/oha.js';
import { getFreePort, killProcessGroup } from '../../src/exec/process-supervisor.js';
import { expandCpuList } from '../../src/exec/system.js';
import { evaluateQuantileEligibility } from '../../src/core/quantile-eligibility.js';
import { MAX_CLIENT_CPU_BUSY_PCT, startInterferenceWindow } from '../../src/measure/cpu-busy.js';
import { clockTicksPerSecond, readProcCpuTicks } from '../../src/measure/metrics.js';
import { runOhaLoad, runWrkLoad } from '../../src/measure/xray-load-runner.js';
import { buildScenarioUrl, commandForRuntime, startIsolatedServer } from './target-launch.mjs';

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

export function collectInterferencePeaks(wirePass, pmuPass) {
  const onlyFinite = (values) => values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const wrkIntf = wirePass?.interference?.wrk;
  const ohaIntf = wirePass?.interference?.oha;
  return {
    clientCpuPeaks: onlyFinite([
      wirePass?.wrk?.clientCpuPct,
      wirePass?.oha?.clientCpuPct,
      wrkIntf?.clientCpuPct,
      wrkIntf?.clientMaxSingleCpuPct,
      ohaIntf?.clientCpuPct,
      ohaIntf?.clientMaxSingleCpuPct,
      pmuPass?.clientCpuPct,
      pmuPass?.clientMaxSingleCpuPct,
    ]),
    clientSiblingNoisePeaks: onlyFinite([
      wirePass?.wrk?.clientSiblingNoisePct,
      wirePass?.oha?.clientSiblingNoisePct,
      wrkIntf?.clientSiblingNoisePct,
      wrkIntf?.clientSiblingPeakPct,
      ohaIntf?.clientSiblingNoisePct,
      ohaIntf?.clientSiblingPeakPct,
      pmuPass?.clientSiblingNoisePct,
      pmuPass?.clientSiblingPeakPct,
    ]),
    serverSiblingNoisePeaks: onlyFinite([
      wrkIntf?.serverSiblingNoisePct,
      wrkIntf?.serverSiblingPeakPct,
      ohaIntf?.serverSiblingNoisePct,
      ohaIntf?.serverSiblingPeakPct,
      pmuPass?.serverSiblingNoisePct,
      pmuPass?.serverSiblingPeakPct,
    ]),
  };
}

export function classifyWireClientSaturation({
  wrkClientCpuPct = null,
  wrkClientMaxSingleCpuPct = null,
  ohaClientCpuPct = null,
  ohaClientMaxSingleCpuPct = null,
} = {}) {
  const saturatedTools = [];
  const wrkPeak = Math.max(
    typeof wrkClientCpuPct === 'number' ? wrkClientCpuPct : -1,
    typeof wrkClientMaxSingleCpuPct === 'number' ? wrkClientMaxSingleCpuPct : -1
  );
  const ohaPeak = Math.max(
    typeof ohaClientCpuPct === 'number' ? ohaClientCpuPct : -1,
    typeof ohaClientMaxSingleCpuPct === 'number' ? ohaClientMaxSingleCpuPct : -1
  );
  if (wrkPeak >= MAX_CLIENT_CPU_BUSY_PCT) saturatedTools.push(`wrk(${wrkPeak}%)`);
  if (ohaPeak >= MAX_CLIENT_CPU_BUSY_PCT) saturatedTools.push(`oha(${ohaPeak}%)`);
  return {
    status: saturatedTools.length > 0 ? 'INVALID_CLIENT_SATURATED' : 'OK',
    saturatedTools,
  };
}

export function parseRateSweepFactors(raw) {
  if (!raw) return [];
  if (raw === true) return [0.25, 0.4, 0.55, 0.7, 0.85];
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 1);
}

export function passesSweepSlo(pt, sloMs = 5, maxRateDropPct = 10) {
  if (!pt || typeof pt.p95Ms !== 'number' || !Number.isFinite(pt.p95Ms) || pt.p95Ms < 0) return false;
  if (pt.goodputStatus !== 'measured') return false;
  if (typeof pt.goodputRps !== 'number' || !Number.isFinite(pt.goodputRps)) return false;
  if ((pt.offeredRate ?? 0) > 0 && pt.goodputRps <= 0) return false;
  if ((pt.offeredRate ?? 0) > 0 && pt.goodputRps < pt.offeredRate * (1 - maxRateDropPct / 100)) return false;
  if ((pt.malformedStatusCount ?? 0) > 0 || (pt.malformedErrorCount ?? 0) > 0) return false;
  if (pt.distributionIntegrityValid !== true) return false;
  if (pt.missingStatusDist === true || pt.missingErrorDist === true || pt.emptyStatusDist === true) return false;
  if (pt.latencyPercentilesValid === false) return false;
  if ((pt.nonOk ?? 0) > 0 || (pt.errorsTotal ?? 0) > 0) return false;
  if (typeof pt.clientCpuPct !== 'number' || !Number.isFinite(pt.clientCpuPct)) return false;
  if (typeof pt.clientSiblingNoisePct === 'number' && pt.clientSiblingNoisePct >= 15) return false;
  if (typeof pt.serverSiblingNoisePct === 'number' && pt.serverSiblingNoisePct >= 15) return false;
  if (pt.saturated !== false) return false;
  return pt.p95Ms <= sloMs;
}

export function analyzeRateSweep(points, sloMs = 5, maxRateDropPct = 10) {
  const sorted = [...points].sort((a, b) => a.offeredRate - b.offeredRate);
  let sawFail = false;
  let nonMonotonic = false;
  let highestPass = null;
  let lowestFail = null;
  for (const pt of sorted) {
    const ok = passesSweepSlo(pt, sloMs, maxRateDropPct);
    if (ok) {
      if (sawFail) nonMonotonic = true;
      highestPass = pt;
    } else {
      sawFail = true;
      if (lowestFail === null) lowestFail = pt;
    }
  }
  const capacityStatus =
    sorted.length === 0
      ? 'unavailable'
      : nonMonotonic
        ? 'non_monotonic_unstable'
        : highestPass && !lowestFail
          ? 'lower_bound_only'
          : !highestPass && lowestFail
            ? 'below_lowest_rate'
            : 'bounded_knee';
  return { sorted, highestPass, lowestFail, nonMonotonic, capacityStatus };
}

export function buildInterleavedSweepOrder(rates) {
  const asc = [...rates].sort((a, b) => a - b);
  const desc = [...asc].reverse();
  const order = [];
  for (let i = 0; i < asc.length; i++) {
    order.push(i % 2 === 0 ? asc[i] : desc[Math.floor(i / 2)]);
  }
  return [...new Set([...order, ...asc])];
}

export async function runPass1Wire({
  target,
  rt,
  scenario,
  connections,
  threads,
  warmup,
  duration,
  diagDuration = '15s',
  offeredRate,
  sloMs = 5,
  rateSweepFactors = [],
  pins,
  workDir,
}) {
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  const clientCpus = pins.clientPin ? expandCpuList(pins.clientPin) : [];
  const winConfig = {
    clientCpus,
    clientSiblingCpus: pins.clientSiblingCpus ?? [],
    serverCpus: pins.serverCpus ?? (pins.serverPin ? expandCpuList(pins.serverPin) : []),
    serverSiblingCpus: pins.serverSiblingCpus ?? [],
    osCpus: pins.osCpus ?? [],
  };
  const clkTck = clockTicksPerSecond().hz;
  const srv = await startIsolatedServer({
    cmd: commandForRuntime(rt),
    args: target.baseArgs,
    port,
    pinCores: pins.serverPin,
  });

  try {
    if (parseDuration(warmup) > 0) {
      if (hasBinary('wrk')) {
        await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p1-warmup' });
      } else if (hasOha()) {
        await runOhaLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin });
      }
      await SLEEP(300);
    }

    let wrkRes = null;
    let wrkIntf = null;
    if (hasBinary('wrk')) {
      const win = clientCpus.length > 0 ? startInterferenceWindow(winConfig) : null;
      wrkRes = await runWrkLoad({ url, scenario, connections, threads, duration, clientPin: pins.clientPin, workDir, name: 'p1-wrk' });
      wrkIntf = win?.stop() ?? null;
      await SLEEP(300);
    }

    let ohaRes = null;
    let ohaIntf = null;
    let serverCpuUsPerReq = null;
    const rateSweep = [];
    let rateSweepMeta = null;
    if (hasOha()) {
      const targetRate = offeredRate || (wrkRes?.rps ? Math.max(1000, Math.round(wrkRes.rps * 0.55)) : null);
      const t0 = readProcCpuTicks(srv.child.pid);
      const win = clientCpus.length > 0 ? startInterferenceWindow(winConfig) : null;
      ohaRes = await runOhaLoad({ url, scenario, connections, threads, duration, rate: targetRate, sloMs, clientPin: pins.clientPin });
      ohaIntf = win?.stop() ?? null;
      const t1 = readProcCpuTicks(srv.child.pid);
      if (t0 !== null && t1 !== null && ohaRes.requests > 0) {
        const cpuSec = (t1 - t0) / clkTck;
        serverCpuUsPerReq = Math.round(((cpuSec * 1e6) / ohaRes.requests) * 100) / 100;
      }
      ohaRes.offeredRate = targetRate;

      if (rateSweepFactors.length > 0 && wrkRes?.rps) {
        const sweepPlan = planRefinedRateSweep({ peakRps: wrkRes.rps, coarseFactors: rateSweepFactors });
        const runSweepPoint = async (sweepRate, factor, phase = 'coarse') => {
          await SLEEP(250);
          const sWin = clientCpus.length > 0 ? startInterferenceWindow(winConfig) : null;
          const sRes = await runOhaLoad({ url, scenario, connections, threads, duration: diagDuration, rate: sweepRate, sloMs, clientPin: pins.clientPin });
          const sIntf = sWin?.stop() ?? null;
          return {
            factor,
            offeredRate: sweepRate,
            rps: Math.round(sRes.rps),
            goodputRps: sRes.rates?.goodputRps?.value ?? null,
            goodputStatus: sRes.rates?.goodputRps?.status ?? 'unavailable',
            p50: sRes.latency?.p50 ?? null,
            p95Ms: sRes.p95Ms,
            p99: sRes.latency?.p99 ?? null,
            p999: sRes.latency?.p999 ?? null,
            nonOk: sRes.errors?.nonOk ?? null,
            errorsTotal: sRes.errors?.total ?? null,
            malformedStatusCount: sRes.distributionIntegrity?.malformedStatusCount ?? 0,
            malformedErrorCount: sRes.distributionIntegrity?.malformedErrorCount ?? 0,
            missingStatusDist: sRes.distributionIntegrity?.missingStatusDist === true,
            missingErrorDist: sRes.distributionIntegrity?.missingErrorDist === true,
            emptyStatusDist: sRes.distributionIntegrity?.emptyStatusDist === true,
            latencyPercentilesValid: sRes.distributionIntegrity?.latencyPercentilesValid === true,
            distributionIntegrityValid: sRes.distributionIntegrity?.valid === true,
            precision: phase === 'coarse' ? 'coarse_single_sample' : 'confirmed_midpoint',
            saturated: sIntf ? Boolean(sIntf.saturated) : null,
            clientCpuPct: sIntf?.clientCpuPct ?? null,
            clientSiblingNoisePct: sIntf?.clientSiblingNoisePct ?? null,
            serverSiblingNoisePct: sIntf?.serverSiblingNoisePct ?? null,
            serverCpuPct: sIntf?.serverCpuPct ?? null,
            duration: diagDuration,
            reusedPrimary: false,
            phase,
          };
        };

        const interleavedRates = buildInterleavedSweepOrder(sweepPlan.coarseRates);
        for (const sweepRate of interleavedRates) {
          const factor = Math.round((sweepRate / wrkRes.rps) * 100) / 100;
          rateSweep.push(await runSweepPoint(sweepRate, factor, 'coarse'));
        }
        let analysis = analyzeRateSweep(rateSweep, sloMs);
        if (analysis.highestPass && analysis.lowestFail) {
          const midRate = refineKneeMidpoint({
            highestPassingRps: analysis.highestPass.offeredRate,
            lowestFailingRps: analysis.lowestFail.offeredRate,
          });
          if (midRate !== null) {
            const factor = Math.round((midRate / wrkRes.rps) * 100) / 100;
            for (let r = 0; r < sweepPlan.confirmRepeats; r++) {
              rateSweep.push(await runSweepPoint(midRate, factor, `midpoint_confirm_${r + 1}`));
            }
          }
          analysis = analyzeRateSweep(rateSweep, sloMs);
        }
        rateSweep.sort((a, b) => a.offeredRate - b.offeredRate);
        rateSweepMeta = {
          confirmRepeats: sweepPlan.confirmRepeats,
          order: interleavedRates,
          capacityStatus: analysis.capacityStatus,
          nonMonotonic: analysis.nonMonotonic,
          highestPassingRps: analysis.highestPass?.offeredRate ?? null,
          lowestFailingRps: analysis.lowestFail?.offeredRate ?? null,
        };
      }
    }

    const wrkClientCpu = wrkIntf?.clientCpuPct ?? null;
    const ohaClientCpu = ohaIntf?.clientCpuPct ?? null;
    const wrkSiblingNoise = wrkIntf?.clientSiblingNoisePct ?? null;
    const ohaSiblingNoise = ohaIntf?.clientSiblingNoisePct ?? null;
    const saturation = classifyWireClientSaturation({
      wrkClientCpuPct: wrkClientCpu,
      wrkClientMaxSingleCpuPct: wrkIntf?.clientMaxSingleCpuPct ?? null,
      ohaClientCpuPct: ohaClientCpu,
      ohaClientMaxSingleCpuPct: ohaIntf?.clientMaxSingleCpuPct ?? null,
    });
    const hostNoisy = Boolean(wrkIntf?.noisy || ohaIntf?.noisy || wrkIntf?.serverNoisy || ohaIntf?.serverNoisy);

    return {
      status: saturation.status === 'OK' && hostNoisy ? 'HOST_INTERFERENCE_DETECTED' : saturation.status,
      saturatedTools: saturation.saturatedTools,
      interference: {
        clientSiblingNoisePct: [wrkSiblingNoise, ohaSiblingNoise].filter((v) => typeof v === 'number').reduce((m, v) => Math.max(m, v), null),
        wrk: wrkIntf,
        oha: ohaIntf,
      },
      wrk: wrkRes ? { rps: wrkRes.rps, requests: wrkRes.requests, latency: wrkRes.latency, errors: wrkRes.errors, wallDurationSec: wrkRes.wallDurationSec, clientCpuPct: wrkClientCpu, clientSiblingNoisePct: wrkSiblingNoise } : null,
      oha: ohaRes
        ? {
            rps: ohaRes.rps,
            offeredRate: ohaRes.offeredRate,
            loadModel: ohaRes.loadModel,
            requests: ohaRes.requests,
            okRequests: ohaRes.okRequests,
            latency: ohaRes.latency,
            actualObservedLatency: ohaRes.actualObservedLatency ?? null,
            scheduledStartToCompletionLatency: ohaRes.scheduledStartToCompletionLatency ?? null,
            rates: ohaRes.rates ?? null,
            successHistogram: ohaRes.successHistogram ?? null,
            distributionIntegrity: ohaRes.distributionIntegrity ?? null,
            wallDurationSec: ohaRes.wallDurationSec ?? null,
            driverDurationSec: ohaRes.driverDurationSec ?? null,
            quantileEligibility: evaluateQuantileEligibility({
              okRequests: ohaRes.okRequests ?? ohaRes.requests ?? 0,
              driver: 'oha',
              trialCount: 1,
            }),
            p95Ms: ohaRes.p95Ms,
            errors: ohaRes.errors,
            statusCodes: ohaRes.statusCodes,
            clientCpuPct: ohaClientCpu,
            clientSiblingNoisePct: ohaSiblingNoise,
          }
        : null,
      rateSweep,
      rateSweepMeta,
      serverCpuUsPerReq,
    };
  } finally {
    await killProcessGroup(srv.child, 800);
  }
}
