import {
  buildEnvironmentFingerprint,
  compareSchemaCompatibility,
  diffEnvironmentFingerprints,
  diffOptionalFingerprintCaveats,
} from '../core/environment-fingerprint.js';
import { bootstrapRatio, hashSeed } from '../report/ratio.js';
import { evaluateMandatoryCellCoverage } from './workload-budgets.js';

export const COMPARE_SCHEMA = 'nextrush-benchmark-compare/v2';

function isCellInvalid(result) {
  return Boolean(
    result?.invalid ||
      result?.allInvalid === true ||
      result?.evidence?.validity?.status === 'INVALID_CONTAMINATED'
  );
}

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
          invalid: isCellInvalid(result),
        });
      }
    }
  }
  return cells;
}

function verdictOf(ci) {
  if (!ci.resolved) return 'unresolved';
  if (ci.lo > 1) return 'faster';
  if (ci.hi < 1) return 'slower';
  return 'tie';
}

export function compareRuns(reportA, reportB, { samples, mandatoryCells = null } = {}) {
  const schemaCompatibility = compareSchemaCompatibility(reportA, reportB);
  if (!schemaCompatibility.compatible) {
    return {
      schema: COMPARE_SCHEMA,
      comparisonMode: 'advisory_unpaired',
      comparisonVerdict: 'INCOMPARABLE',
      schemaCompatibility,
      mismatches: [
        {
          field: 'schemaVersion',
          required: true,
          reason: schemaCompatibility.code,
          baseline: reportA?.schemaVersion ?? 'missing',
          latest: reportB?.schemaVersion ?? 'missing',
        },
      ],
      a: { runId: reportA?.runId ?? null, commit: reportA?.git?.commit ?? null },
      b: { runId: reportB?.runId ?? null, commit: reportB?.git?.commit ?? null },
      direction: 'ratio is B over A: above 1 means B is faster',
      interval: '95% percentile bootstrap over per-run throughput',
      caveats: [schemaCompatibility.reason],
      coverage: { verdict: 'INCOMPARABLE', requiredCount: 0, presentCount: 0, missingCells: [] },
      summary: { faster: 0, slower: 0, tie: 0, unresolved: 0, invalid: 0, onlyInA: 0, onlyInB: 0 },
      cells: [],
    };
  }

  const fpA = buildEnvironmentFingerprint(reportA);
  const fpB = buildEnvironmentFingerprint(reportB);
  const mismatches = diffEnvironmentFingerprints(fpA, fpB);
  const optionalCaveats = diffOptionalFingerprintCaveats(fpA, fpB);
  if (mismatches.length > 0) {
    return {
      schema: COMPARE_SCHEMA,
      comparisonMode: 'advisory_unpaired',
      comparisonVerdict: 'INCOMPARABLE',
      schemaCompatibility,
      fingerprints: { a: fpA.staticHash, b: fpB.staticHash },
      mismatches,
      a: { runId: reportA.runId, commit: reportA.git?.commit ?? null },
      b: { runId: reportB.runId, commit: reportB.git?.commit ?? null },
      direction: 'ratio is B over A: above 1 means B is faster',
      interval: '95% percentile bootstrap over per-run throughput',
      caveats: [
        ...mismatches.map(
          (m) => `${m.field} (${m.reason}): ${JSON.stringify(m.baseline)} vs ${JSON.stringify(m.latest)}`
        ),
        ...optionalCaveats,
      ],
      coverage: { verdict: 'INCOMPARABLE', requiredCount: 0, presentCount: 0, missingCells: [] },
      summary: { faster: 0, slower: 0, tie: 0, unresolved: 0, invalid: 0, onlyInA: 0, onlyInB: 0 },
      cells: [],
    };
  }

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
    comparisonVerdict: 'COMPARABLE',
    schemaCompatibility,
    fingerprints: { a: fpA.staticHash, b: fpB.staticHash },
    mismatches: [],
    a: { runId: reportA.runId, commit: reportA.git?.commit ?? null },
    b: { runId: reportB.runId, commit: reportB.git?.commit ?? null },
    direction: 'ratio is B over A: above 1 means B is faster',
    interval: '95% percentile bootstrap over per-run throughput',
    caveats: optionalCaveats,
    coverage,
    summary,
    cells,
  };
}
