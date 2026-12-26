#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { parseArgs } from '../src/core/args.js';
import { parseLatencyToMs } from '../src/core/stats.js';
import { computeDifferentialHotspots } from '../src/measure/xray-parsers.js';

function numDelta(beforeVal, afterVal, { lowerIsBetter = false } = {}) {
  if (typeof beforeVal !== 'number' || typeof afterVal !== 'number' || !Number.isFinite(beforeVal) || !Number.isFinite(afterVal)) {
    return null;
  }
  const abs = Math.round((afterVal - beforeVal) * 1000) / 1000;
  const pct = beforeVal !== 0 ? Math.round(((afterVal - beforeVal) / beforeVal) * 1000) / 10 : null;
  const improved = lowerIsBetter ? afterVal < beforeVal : afterVal > beforeVal;
  return { before: beforeVal, after: afterVal, abs, pct, improved };
}

function latDelta(beforeStr, afterStr) {
  const b = typeof beforeStr === 'number' ? beforeStr : parseLatencyToMs(beforeStr);
  const a = typeof afterStr === 'number' ? afterStr : parseLatencyToMs(afterStr);
  return numDelta(b, a, { lowerIsBetter: true });
}

export function buildXrayDiff(before, after) {
  const bEl = before?.passes?.mem?.eventLoop;
  const aEl = after?.passes?.mem?.eventLoop;
  const sameRuntime = Boolean(before?.runtime && after?.runtime && before.runtime === after.runtime);
  const elComparable =
    (!bEl?.metricName && !aEl?.metricName) ||
    (bEl?.metricName === aEl?.metricName && (sameRuntime || (bEl?.comparableAcrossRuntimes !== false && aEl?.comparableAcrossRuntimes !== false)));
  const eluMetric = elComparable ? numDelta(bEl?.p99Ms, aEl?.p99Ms, { lowerIsBetter: true }) : null;
  const metrics = {
    closedLoopRps: numDelta(before?.passes?.wire?.wrk?.rps, after?.passes?.wire?.wrk?.rps),
    openLoopP50Ms: latDelta(before?.passes?.wire?.oha?.latency?.p50, after?.passes?.wire?.oha?.latency?.p50),
    openLoopP95Ms: numDelta(before?.passes?.wire?.oha?.p95Ms, after?.passes?.wire?.oha?.p95Ms, { lowerIsBetter: true }),
    openLoopP99Ms: latDelta(before?.passes?.wire?.oha?.latency?.p99, after?.passes?.wire?.oha?.latency?.p99),
    openLoopP999Ms: latDelta(before?.passes?.wire?.oha?.latency?.p999, after?.passes?.wire?.oha?.latency?.p999),
    serverCpuUsPerReq: numDelta(before?.passes?.wire?.serverCpuUsPerReq, after?.passes?.wire?.serverCpuUsPerReq, { lowerIsBetter: true }),
    instructionsPerReq: numDelta(before?.passes?.pmu?.instructionsPerReq, after?.passes?.pmu?.instructionsPerReq, { lowerIsBetter: true }),
    cyclesPerReq: numDelta(before?.passes?.pmu?.cyclesPerReq, after?.passes?.pmu?.cyclesPerReq, { lowerIsBetter: true }),
    branchMissPct: numDelta(before?.passes?.pmu?.branchMissPct, after?.passes?.pmu?.branchMissPct, { lowerIsBetter: true }),
    l1iLoadMissesPerReq: numDelta(before?.passes?.pmu?.l1iLoadMissesPerReq, after?.passes?.pmu?.l1iLoadMissesPerReq, { lowerIsBetter: true }),
    l1dLoadMissesPerReq: numDelta(before?.passes?.pmu?.l1dLoadMissesPerReq, after?.passes?.pmu?.l1dLoadMissesPerReq, { lowerIsBetter: true }),
    dtlbLoadMissesPerReq: numDelta(before?.passes?.pmu?.dtlbLoadMissesPerReq, after?.passes?.pmu?.dtlbLoadMissesPerReq, { lowerIsBetter: true }),
    llcLoadMissesPerReq: numDelta(before?.passes?.pmu?.llcLoadMissesPerReq, after?.passes?.pmu?.llcLoadMissesPerReq, { lowerIsBetter: true }),
    tmaRetiringPct: numDelta(before?.passes?.pmu?.tma?.retiringPct, after?.passes?.pmu?.tma?.retiringPct),
    tmaBadSpecPct: numDelta(before?.passes?.pmu?.tma?.badSpecPct, after?.passes?.pmu?.tma?.badSpecPct, { lowerIsBetter: true }),
    tmaFrontendBoundPct: numDelta(before?.passes?.pmu?.tma?.frontendBoundPct, after?.passes?.pmu?.tma?.frontendBoundPct, { lowerIsBetter: true }),
    tmaBackendBoundPct: numDelta(before?.passes?.pmu?.tma?.backendBoundPct, after?.passes?.pmu?.tma?.backendBoundPct, { lowerIsBetter: true }),
    deoptCount: numDelta(before?.passes?.cpu?.deopts?.deoptCount, after?.passes?.cpu?.deopts?.deoptCount, { lowerIsBetter: true }),
    bailoutCount: numDelta(before?.passes?.cpu?.deopts?.bailoutCount, after?.passes?.cpu?.deopts?.bailoutCount, { lowerIsBetter: true }),
    gcPauseMs: numDelta(before?.passes?.mem?.gc?.totalPauseMs, after?.passes?.mem?.gc?.totalPauseMs, { lowerIsBetter: true }),
    gcMaxPauseMs: numDelta(before?.passes?.mem?.gc?.maxPauseMs, after?.passes?.mem?.gc?.maxPauseMs, { lowerIsBetter: true }),
    eventLoopP99Ms: eluMetric,
    privateDirtyKb: numDelta(before?.passes?.mem?.smapsAfter?.privateDirtyKb, after?.passes?.mem?.smapsAfter?.privateDirtyKb, { lowerIsBetter: true }),
    syscallsPerReq: numDelta(before?.passes?.os?.strace?.syscallsPerReq, after?.passes?.os?.strace?.syscallsPerReq, { lowerIsBetter: true }),
    coldStartMs: numDelta(before?.passes?.os?.hyperfine?.medianMs, after?.passes?.os?.hyperfine?.medianMs, { lowerIsBetter: true }),
  };

  const rpsChange = metrics.closedLoopRps?.pct;
  const instrChange = metrics.instructionsPerReq?.pct;
  let crossMetricAgreement = 'INSUFFICIENT_DATA';
  if (typeof rpsChange === 'number' && typeof instrChange === 'number') {
    if (rpsChange > 1 && instrChange < -1) crossMetricAgreement = 'AGREED_WIN';
    else if (rpsChange < -1 && instrChange > 1) crossMetricAgreement = 'AGREED_REGRESSION';
    else if (Math.abs(instrChange) <= 1 && Math.abs(rpsChange) <= 3) crossMetricAgreement = 'WITHIN_NOISE';
    else crossMetricAgreement = 'DIVERGENT_INSPECT';
  } else if (typeof metrics.serverCpuUsPerReq?.pct === 'number' && typeof rpsChange === 'number') {
    if (rpsChange > 1 && metrics.serverCpuUsPerReq.pct < -1) crossMetricAgreement = 'AGREED_WIN';
    else if (rpsChange < -1 && metrics.serverCpuUsPerReq.pct > 1) crossMetricAgreement = 'AGREED_REGRESSION';
    else if (Math.abs(rpsChange) <= 3) crossMetricAgreement = 'WITHIN_NOISE';
    else crossMetricAgreement = 'PARTIAL_SIGNAL';
  }

  const diffFlame = computeDifferentialHotspots(before?.passes?.cpu?.hotspots ?? [], after?.passes?.cpu?.hotspots ?? []);
  const remainingTop = (after?.passes?.cpu?.hotspots ?? []).slice(0, 10);

  const environmentMismatches = [];
  if (before?.runtime && after?.runtime && before.runtime !== after.runtime) {
    environmentMismatches.push(`runtime: ${before.runtime} vs ${after.runtime}`);
  }
  if (before?.runtimeVersion && after?.runtimeVersion && before.runtimeVersion !== after.runtimeVersion) {
    environmentMismatches.push(`runtimeVersion: ${before.runtimeVersion} vs ${after.runtimeVersion}`);
  }
  if (before?.scenario && after?.scenario && before.scenario !== after.scenario) {
    environmentMismatches.push(`scenario: ${before.scenario} vs ${after.scenario}`);
  }
  if (before?.mode && after?.mode && before.mode !== after.mode) {
    environmentMismatches.push(`mode: ${before.mode} vs ${after.mode}`);
  }
  if (before?.target && after?.target && before.target !== after.target) {
    environmentMismatches.push(`target: ${before.target} vs ${after.target}`);
  }
  if (before?.connections != null && after?.connections != null && before.connections !== after.connections) {
    environmentMismatches.push(`connections: ${before.connections} vs ${after.connections}`);
  }
  if (before?.duration && after?.duration && before.duration !== after.duration) {
    environmentMismatches.push(`duration: ${before.duration} vs ${after.duration}`);
  }
  if (before?.warmup && after?.warmup && before.warmup !== after.warmup) {
    environmentMismatches.push(`warmup: ${before.warmup} vs ${after.warmup}`);
  }
  const bRate = before?.passes?.wire?.oha?.offeredRate ?? null;
  const aRate = after?.passes?.wire?.oha?.offeredRate ?? null;
  if (bRate !== aRate) {
    environmentMismatches.push(`offeredRate: ${bRate ?? 'auto'} vs ${aRate ?? 'auto'}`);
  }
  const bHash = before?.scenarioManifest?.manifestHash;
  const aHash = after?.scenarioManifest?.manifestHash;
  if (bHash && aHash && bHash !== aHash) {
    environmentMismatches.push(`scenarioManifestHash: ${bHash} vs ${aHash}`);
  }
  if (before?.host?.noTurbo != null && after?.host?.noTurbo != null && before.host.noTurbo !== after.host.noTurbo) {
    environmentMismatches.push(`noTurbo: ${before.host.noTurbo} vs ${after.host.noTurbo}`);
  }
  if ((before?.governor ?? []).join(',') !== (after?.governor ?? []).join(',')) {
    environmentMismatches.push(`governor: ${(before?.governor ?? []).join(',')} vs ${(after?.governor ?? []).join(',')}`);
  }
  if (before?.passes?.pmu || after?.passes?.pmu) {
    const bMux = before?.passes?.pmu?.minMuxPct;
    const aMux = after?.passes?.pmu?.minMuxPct;
    if (typeof bMux !== 'number' || typeof aMux !== 'number' || bMux < 90 || aMux < 90) {
      environmentMismatches.push(`invalid or low PMU mux: before=${bMux ?? 'n/a'}% after=${aMux ?? 'n/a'}%`);
    }
  }

  return {
    schema: 'nextrush-xray-diff/v1',
    createdAt: new Date().toISOString(),
    runtime: after?.runtime || before?.runtime,
    scenario: after?.scenario || before?.scenario,
    beforeCommit: before?.git?.commit,
    afterCommit: after?.git?.commit,
    beforeMode: before?.verdictClass,
    afterMode: after?.verdictClass,
    comparable: environmentMismatches.length === 0,
    environmentMismatches,
    crossMetricAgreement,
    metrics,
    differentialFlamegraph: diffFlame.slice(0, 20),
    remainingTopHotspots: remainingTop,
  };
}

function fmtDelta(row) {
  if (!row) return '| n/a | n/a | n/a |';
  if (row.pct === null || row.pct === undefined) {
    const tag = row.improved ? 'IMPROVED' : row.abs === 0 ? 'FLAT' : 'WORSE';
    return `| ${row.before} | ${row.after} | n/a (${tag}) |`;
  }
  const sign = row.pct > 0 ? '+' : '';
  const tag = row.improved ? 'IMPROVED' : row.pct === 0 ? 'FLAT' : 'WORSE';
  return `| ${row.before} | ${row.after} | ${sign}${row.pct}% (${tag}) |`;
}

export function renderXrayDiffMarkdown(diff) {
  const m = diff.metrics;
  const lines = [
    '# 5-Layer Correlated X-Ray Diff',
    '',
    `- **Runtime / Scenario:** \`${diff.runtime}\` / \`${diff.scenario}\``,
    `- **Commits:** \`${diff.beforeCommit || 'unknown'}\` -> \`${diff.afterCommit || 'unknown'}\``,
    `- **Mode:** \`${diff.beforeMode}\` -> \`${diff.afterMode}\``,
    `- **Cross-Metric Agreement (G4):** \`${diff.crossMetricAgreement}\``,
    ...(diff.environmentMismatches?.length > 0
      ? [
          '',
          `> **WARNING — UNCOMPARABLE RUNS:** ${diff.environmentMismatches.join(' | ')}`,
        ]
      : []),
    '',
    '## Multi-Layer Comparison',
    '',
    '| Metric | Before | After | Delta |',
    '| --- | ---: | ---: | --- |',
    `| Pass 1 Closed-Loop RPS (wrk) ${fmtDelta(m.closedLoopRps)}`,
    `| Pass 1 Open-Loop p50 ms (oha) ${fmtDelta(m.openLoopP50Ms)}`,
    `| Pass 1 Open-Loop p95 ms (oha) ${fmtDelta(m.openLoopP95Ms)}`,
    `| Pass 1 Open-Loop p99 ms (oha) ${fmtDelta(m.openLoopP99Ms)}`,
    `| Pass 1 Open-Loop p99.9 ms (oha) ${fmtDelta(m.openLoopP999Ms)}`,
    `| Pass 1 Server CPU us/req ${fmtDelta(m.serverCpuUsPerReq)}`,
    `| Pass 2 PMU instructions:u/req ${fmtDelta(m.instructionsPerReq)}`,
    `| Pass 2 PMU cycles:u/req ${fmtDelta(m.cyclesPerReq)}`,
    `| Pass 2 Branch Miss % ${fmtDelta(m.branchMissPct)}`,
    `| Pass 2 L1i misses/req ${fmtDelta(m.l1iLoadMissesPerReq)}`,
    `| Pass 2 L1d misses/req ${fmtDelta(m.l1dLoadMissesPerReq)}`,
    `| Pass 2 dTLB misses/req ${fmtDelta(m.dtlbLoadMissesPerReq)}`,
    `| Pass 2 LLC misses/req ${fmtDelta(m.llcLoadMissesPerReq)}`,
    `| Pass 2 TMA Retiring % ${fmtDelta(m.tmaRetiringPct)}`,
    `| Pass 2 TMA Bad Spec % ${fmtDelta(m.tmaBadSpecPct)}`,
    `| Pass 2 TMA Frontend Bound % ${fmtDelta(m.tmaFrontendBoundPct)}`,
    `| Pass 2 TMA Backend Bound % ${fmtDelta(m.tmaBackendBoundPct)}`,
    `| Pass 3 V8 Deopts ${fmtDelta(m.deoptCount)}`,
    `| Pass 3 V8 Bailouts ${fmtDelta(m.bailoutCount)}`,
    `| Pass 4 Total GC Pause ms ${fmtDelta(m.gcPauseMs)}`,
    `| Pass 4 Max GC Pause ms ${fmtDelta(m.gcMaxPauseMs)}`,
    `| Pass 4 Event-Loop p99 Lag ms ${fmtDelta(m.eventLoopP99Ms)}`,
    `| Pass 4 Private_Dirty KB ${fmtDelta(m.privateDirtyKb)}`,
    `| Pass 5 Syscalls/req ${fmtDelta(m.syscallsPerReq)}`,
    `| Pass 5 Cold Start ms (hyperfine) ${fmtDelta(m.coldStartMs)}`,
    '',
    '## Differential Flamegraph (Red = New/Regressed, Blue = Reduced)',
    '',
    '| Tag | Before% | After% | Delta% | Function | Location |',
    '| --- | ---: | ---: | ---: | --- | --- |',
    ...diff.differentialFlamegraph.map((d) => {
      const sign = d.deltaPct > 0 ? '+' : '';
      return `| ${d.direction} | ${d.beforePct}% | ${d.afterPct}% | ${sign}${d.deltaPct}% | \`${d.name}\` | \`${d.location || '-'}\` |`;
    }),
    '',
    '## Top Remaining Hotspots (Next Migration Targets)',
    '',
    '| Rank | Self% | Total% | Function | Location |',
    '| ---: | ---: | ---: | --- | --- |',
    ...diff.remainingTopHotspots.map((h, i) => `| ${i + 1} | ${h.selfPct}% | ${h.totalPct ?? '-'}% | \`${h.name}\` | \`${h.location || '-'}\` |`),
  ];
  return lines.join('\n') + '\n';
}

const XRAY_DIFF_FLAGS = {
  values: ['before', 'after', 'out'],
  booleans: ['help', 'json'],
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2), XRAY_DIFF_FLAGS);
  if (args.help || typeof args.before !== 'string' || typeof args.after !== 'string') {
    console.log('Usage: node scripts/xray-diff.mjs --before <before-xray.json> --after <after-xray.json> [--out <dir>]');
    process.exit(args.help ? 0 : 1);
  }
  const before = JSON.parse(readFileSync(args.before, 'utf8'));
  const after = JSON.parse(readFileSync(args.after, 'utf8'));
  const diff = buildXrayDiff(before, after);
  const md = renderXrayDiffMarkdown(diff);
  const outDir = typeof args.out === 'string' ? args.out : dirname(args.after);
  writeFileSync(join(outDir, 'xray-diff.json'), JSON.stringify(diff, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'xray-diff.md'), md, 'utf8');
  console.log(md);
}
