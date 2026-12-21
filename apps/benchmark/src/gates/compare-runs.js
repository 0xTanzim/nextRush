import { bootstrapRatio, hashSeed } from '../report/ratio.js';
import { evaluateMandatoryCellCoverage } from './workload-budgets.js';

export const COMPARE_SCHEMA = 'nextrush-benchmark-compare/v1';

function collectCells(report) {
  const cells = new Map();
  for (const [fwId, fw] of Object.entries(report.results ?? {})) {
    if (fw.error) continue;
    for (const [scenarioId, scenario] of Object.entries(fw.scenarios ?? {})) {
      for (const [conn, result] of Object.entries(scenario.concurrencyResults ?? {})) {
        if (typeof result?.stats?.mean !== 'number') continue;
        cells.set(`${fwId}|${scenarioId}|${conn}`, {
          framework: fwId,
          scenario: scenarioId,
          connections: Number(conn),
          rps: result.stats.mean,
          values: Array.isArray(result.stats.values) ? result.stats.values : [],
          invalid: Boolean(result.invalid),
        });
      }
    }
  }
  return cells;
}

function caveatsFor(a, b) {
  const caveats = [];
  const differs = (label, x, y) => {
    if ((x ?? null) !== (y ?? null)) caveats.push(`${label} differs: ${x ?? 'unknown'} vs ${y ?? 'unknown'}`);
  };
  differs('load tool', a.tool, b.tool);
  differs('CPU', a.system?.cpuModel, b.system?.cpuModel);
  differs('Node.js version', a.system?.nodeVersion, b.system?.nodeVersion);
  differs('CPU pinning', a.system?.cpuPinning, b.system?.cpuPinning);
  differs('client pinning', a.system?.clientPinCores, b.system?.clientPinCores);
  differs('governor', JSON.stringify(a.configuration?.environmentStart?.governor ?? null), JSON.stringify(b.configuration?.environmentStart?.governor ?? null));
  differs('noTurbo', a.configuration?.environmentStart?.turboDisabled, b.configuration?.environmentStart?.turboDisabled);
  differs('profile', a.profile, b.profile);
  differs('run duration', a.configuration?.duration, b.configuration?.duration);
  return caveats;
}

function verdictOf(ci) {
  if (!ci.resolved) return 'unresolved';
  if (ci.lo > 1) return 'faster';
  if (ci.hi < 1) return 'slower';
  return 'tie';
}

export function compareRuns(reportA, reportB, { samples, mandatoryCells = null } = {}) {
  const cellsA = collectCells(reportA);
  const cellsB = collectCells(reportB);
  const summary = { faster: 0, slower: 0, tie: 0, unresolved: 0, invalid: 0, onlyInA: 0, onlyInB: 0 };
  const cells = [];

  for (const [key, a] of cellsA) {
    const b = cellsB.get(key);
    if (!b) {
      summary.onlyInA += 1;
      continue;
    }
    const base = { framework: a.framework, scenario: a.scenario, connections: a.connections };
    if (a.invalid || b.invalid) {
      summary.invalid += 1;
      cells.push({ ...base, verdict: 'invalid', ratio: null, lo: null, hi: null, a: { rps: a.rps }, b: { rps: b.rps } });
      continue;
    }
    const ci = bootstrapRatio(b.values, a.values, { samples, seed: hashSeed(`compare|${key}`) });
    const verdict = verdictOf(ci);
    summary[verdict] += 1;
    cells.push({
      ...base,
      verdict,
      ratio: ci.ratio,
      lo: ci.lo,
      hi: ci.hi,
      a: { rps: a.rps, runs: a.values.length },
      b: { rps: b.rps, runs: b.values.length },
    });
  }
  for (const key of cellsB.keys()) if (!cellsA.has(key)) summary.onlyInB += 1;

  const validComparedKeys = cells
    .filter((c) => c.verdict !== 'invalid' && c.verdict !== 'unresolved')
    .map((c) => `${c.framework}|${c.scenario}|${c.connections}`);
  const coverage = Array.isArray(mandatoryCells)
    ? evaluateMandatoryCellCoverage(validComparedKeys, mandatoryCells)
    : { verdict: 'COMPLETE', requiredCount: 0, presentCount: 0, missingCells: [] };

  return {
    schema: COMPARE_SCHEMA,
    comparisonMode: 'advisory_unpaired',
    a: { runId: reportA.runId, commit: reportA.git?.commit ?? null },
    b: { runId: reportB.runId, commit: reportB.git?.commit ?? null },
    direction: 'ratio is B over A: above 1 means B is faster',
    interval: '95% percentile bootstrap over per-run throughput',
    caveats: caveatsFor(reportA, reportB),
    coverage,
    summary,
    cells,
  };
}
