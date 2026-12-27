import { FRAMEWORKS } from '../../catalog/frameworks.js';
import { SCENARIOS, getScenario } from '../../catalog/scenarios.js';
import { median } from '../core/stats.js';
import { evaluateQuantileEligibility } from '../core/quantile-eligibility.js';
import { bootstrapGeomean, bootstrapRatio, crossesOne, hashSeed } from './ratio.js';

const round1 = (n) => Math.round(n * 10) / 10;

const baselineOf = (fwId, frameworks) => {
  const runtime = FRAMEWORKS[fwId]?.runtime;
  if (!runtime) return null;
  return (
    frameworks.find((fw) => FRAMEWORKS[fw.id]?.isBaseline && FRAMEWORKS[fw.id].runtime === runtime)?.id ??
    null
  );
};

export function rankEntries(entries, { seedKey = '' } = {}) {
  const sorted = [...entries].sort((a, b) => b.rps - a.rps);

  const tied = (higher, lower) =>
    crossesOne(
      bootstrapRatio(higher.values ?? [], lower.values ?? [], {
        seed: hashSeed(`${seedKey}|${higher.fwId}|${lower.fwId}`),
      })
    );

  let leader = null;
  let rank = 0;
  return sorted.map((entry, index) => {
    if (!leader || !tied(leader, entry)) {
      leader = entry;
      rank = index + 1;
    }
    const next = sorted[index + 1];
    return { ...entry, rank, tiedWithNext: next ? tied(entry, next) : false };
  });
}

function cellResources(runs) {
  const usable = runs.map((r) => r.resources).filter((r) => r && r.starved === false);
  if (usable.length === 0) return null;
  const cpuValues = usable.map((r) => r.cpuAvgPct).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const rssValues = usable.map((r) => r.rssPeakBytes).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const cpuMedian = cpuValues.length > 0 ? median(cpuValues) : null;
  const rssMedian = rssValues.length > 0 ? median(rssValues) : null;
  return {
    cpuAvgPct: cpuMedian !== null ? Math.round(cpuMedian * 10) / 10 : null,
    rssPeakBytes: rssMedian !== null ? rssMedian : null,
    runs: usable.length,
  };
}

function isValidPerfSample(perf) {
  return Boolean(perf) && perf.hasMuxWarning !== true && perf.muxValidity?.core?.valid !== false;
}

function isCellContaminated(result) {
  if (result?.evidence?.validity?.status === 'INVALID_CONTAMINATED') return true;
  const runs = Array.isArray(result?.runs) ? result.runs : [];
  if (runs.length === 1 && runs[0]?.evidence?.validity?.status === 'INVALID_CONTAMINATED') return true;
  return false;
}

function readCell(fwResult, scenarioId, conn) {
  const result = fwResult.scenarios?.[scenarioId]?.concurrencyResults?.[conn];
  if (!result || result.allInvalid === true || isCellContaminated(result) || typeof result.stats?.mean !== 'number') {
    return null;
  }

  const runs = result.runs || [];
  const allPerfRuns = runs.map((r) => r.perf).filter(Boolean);
  const perfRuns = allPerfRuns.filter(isValidPerfSample);
  const excludedMuxSamples = allPerfRuns.length - perfRuns.length;
  const avgField = (key) => {
    const vals = perfRuns.map((p) => p[key]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  };
  const perf =
    allPerfRuns.length > 0
      ? {
          ipc: avgField('ipc') !== null ? Math.round(avgField('ipc') * 100) / 100 : null,
          cyclesPerReq: avgField('cyclesPerReq') !== null ? Math.round(avgField('cyclesPerReq')) : null,
          cacheMisses: avgField('cacheMisses') !== null ? Math.round(avgField('cacheMisses')) : null,
          instructions: avgField('instructions') !== null ? Math.round(avgField('instructions')) : null,
          samples: perfRuns.length,
          excludedMuxSamples,
        }
      : null;

  let hasMissingRequests = false;
  const okRequests = runs.reduce((sum, r) => {
    if (typeof r.okRequests === 'number' && Number.isFinite(r.okRequests)) return sum + r.okRequests;
    if (typeof r.requests === 'number' && Number.isFinite(r.requests)) return sum + r.requests;
    hasMissingRequests = true;
    return sum;
  }, 0);
  const validRuns = result.validRuns ?? runs.length;
  const quantileEligibility = evaluateQuantileEligibility({
    okRequests: hasMissingRequests && okRequests === 0 ? null : okRequests,
    trialCount: validRuns,
  });

  const numericNonOk = runs.filter((r) => typeof r.errors?.nonOk === 'number' && Number.isFinite(r.errors.nonOk));
  const nonOk = numericNonOk.length > 0 ? numericNonOk.reduce((n, r) => n + r.errors.nonOk, 0) : null;
  const incompleteNonOk = numericNonOk.length > 0 && numericNonOk.length < runs.length;
  return {
    rps: result.stats.mean,
    values: Array.isArray(result.stats.values) ? result.stats.values : [],
    stddev: typeof result.stats.stddev === 'number' && Number.isFinite(result.stats.stddev) ? result.stats.stddev : null,
    cv: typeof result.stats.cv === 'number' && Number.isFinite(result.stats.cv) ? result.stats.cv : null,
    p50: result.latency?.p50 ?? 'N/A',
    p75: result.latency?.p75 ?? 'N/A',
    p90: result.latency?.p90 ?? 'N/A',
    p95: result.latency?.p95 ?? 'N/A',
    p99: result.latency?.p99 ?? 'N/A',
    p999: result.latency?.p999 ?? 'N/A',
    quantileEligibility,
    nonOk,
    ...(incompleteNonOk ? { incompleteNonOk: true } : {}),
    ...(hasMissingRequests ? { incompleteRequests: true } : {}),
    validRuns,
    invalid: Boolean(result.invalid),
    resources: cellResources(runs),
    ...(perf ? { perf } : {}),
  };
}

function summarizeFrameworkPerf(fw) {
  const allSamples = [];
  for (const scenario of Object.values(fw.scenarios || {})) {
    for (const connRes of Object.values(scenario.concurrencyResults || {})) {
      const runs = connRes.runs || (connRes.run ? [connRes.run] : []);
      for (const r of runs) {
        if (r?.perf) allSamples.push(r.perf);
      }
    }
  }
  if (allSamples.length === 0) return null;
  const samples = allSamples.filter(isValidPerfSample);
  const excludedMuxSamples = allSamples.length - samples.length;
  const avg = (key) => {
    const vals = samples.map((p) => p[key]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  };
  const sum = (key) => {
    const vals = samples.map((p) => p[key]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) : null;
  };
  return {
    samples: samples.length,
    excludedMuxSamples,
    ipc: avg('ipc') !== null ? Math.round(avg('ipc') * 100) / 100 : null,
    cyclesPerReq: avg('cyclesPerReq') !== null ? Math.round(avg('cyclesPerReq')) : null,
    instructions: sum('instructions') !== null ? Math.round(sum('instructions')) : null,
    cacheMisses: sum('cacheMisses') !== null ? Math.round(sum('cacheMisses')) : null,
  };
}

function collectFrameworks(report) {
  const ok = [];
  const failed = [];

  for (const [id, fw] of Object.entries(report.results || {})) {
    if (fw.error) {
      failed.push({ id, name: fw.framework || id, error: fw.error });
      continue;
    }
    const perf = summarizeFrameworkPerf(fw);
    ok.push({
      id,
      name: fw.framework || id,
      memory: fw.memory || null,
      cpu: fw.cpu || null,
      gc: fw.gc || null,
      perf,
      sampleCoverage: fw.sampleCoverage || null,
    });
  }
  return { frameworks: ok, failed };
}

function collectConnections(report, frameworks) {
  const declared = report.configuration?.connections;
  if (Array.isArray(declared) && declared.length > 0) return [...declared];

  const seen = new Set();
  for (const fw of frameworks) {
    for (const scenario of Object.values(report.results[fw.id].scenarios || {})) {
      for (const conn of Object.keys(scenario.concurrencyResults || {})) seen.add(Number(conn));
    }
  }
  return [...seen].sort((a, b) => a - b);
}

function collectScenarios(report, frameworks) {
  const ids = report.configuration?.scenarios?.length
    ? report.configuration.scenarios
    : [...new Set(frameworks.flatMap((fw) => Object.keys(report.results[fw.id].scenarios || {})))];

  return ids.map((id) => {
    const config = getScenario(id);
    const observed = frameworks
      .map((fw) => report.results[fw.id].scenarios?.[id]?.scenario)
      .find(Boolean);
    return {
      id,
      name: config?.name || observed || id,
      category: config?.category || 'unknown',
      description: config?.description || '',
      identicalOutput: config?.identicalOutput === true,
      equalWork: config?.equalWork !== false,
      workNotes: config?.workNotes ?? null,
      order: SCENARIOS.findIndex((s) => s.id === id),
    };
  });
}

function buildRatios(cells, scenarios, connections, frameworks) {
  const ratios = {};
  for (const scenario of scenarios) {
    ratios[scenario.id] = {};
    for (const conn of connections) {
      const perFramework = {};
      for (const fw of frameworks) {
        const cell = cells[fw.id][scenario.id][conn];
        if (!cell) continue;
        const baselineId = baselineOf(fw.id, frameworks);
        const baseCell = baselineId ? cells[baselineId][scenario.id][conn] : null;

        if (baselineId === fw.id) {
          perFramework[fw.id] = { ratio: 1, lo: 1, hi: 1, resolved: true, tie: true, baselineId };
        } else if (baseCell) {
          const ci = bootstrapRatio(cell.values, baseCell.values, {
            seed: hashSeed(`${scenario.id}|${conn}|${fw.id}|${baselineId}`),
          });
          perFramework[fw.id] = { ...ci, tie: crossesOne(ci), baselineId };
        } else {
          perFramework[fw.id] = {
            ratio: null,
            lo: null,
            hi: null,
            resolved: false,
            tie: null,
            baselineId,
          };
        }
      }
      ratios[scenario.id][conn] = perFramework;
    }
  }
  return ratios;
}

function findAboveBaseline(ratios, scenarios, connections, frameworks) {
  const found = [];
  for (const scenario of scenarios) {
    for (const conn of connections) {
      for (const fw of frameworks) {
        const ci = ratios[scenario.id]?.[conn]?.[fw.id];
        if (!ci || ci.baselineId === fw.id || !ci.resolved || !(ci.lo > 1)) continue;
        found.push({
          fwId: fw.id,
          name: fw.name,
          scenarioId: scenario.id,
          scenarioName: scenario.name,
          connection: conn,
          baselineId: ci.baselineId,
          ratio: ci.ratio,
          lo: ci.lo,
          hi: ci.hi,
        });
      }
    }
  }
  return found;
}

const intervalsTie = (leader, row) =>
  !row.resolved || !leader.resolved || (row.hi >= leader.lo && row.lo <= leader.hi);

function frameworkRatio(fwId, cells, scenarioIds, connections, frameworks) {
  const baselineId = baselineOf(fwId, frameworks);
  const pairs = [];
  for (const scenarioId of scenarioIds) {
    for (const conn of connections) {
      const cell = cells[fwId][scenarioId][conn];
      const baseCell = baselineId ? cells[baselineId][scenarioId][conn] : null;
      if (cell && baseCell) pairs.push({ num: cell.values, den: baseCell.values });
    }
  }
  if (pairs.length === 0) return { ratio: null, lo: null, hi: null, resolved: false, cells: 0 };
  if (baselineId === fwId) return { ratio: 1, lo: 1, hi: 1, resolved: true, cells: pairs.length };
  return bootstrapGeomean(pairs, {
    seed: hashSeed(`${fwId}|${baselineId}|${connections.join(',')}|${scenarioIds.join(',')}`),
  });
}

function buildOverall(rankings, cells, scenarioIds, connections, frameworks) {
  const wins = new Map();
  const sharedLeads = new Map();
  const ranks = new Map();
  const present = new Set();
  const scenariosScored = new Set();
  let cellCount = 0;

  for (const scenarioId of scenarioIds) {
    for (const conn of connections) {
      const entries = rankings[scenarioId]?.[conn] || [];
      if (entries.length === 0) continue;
      cellCount += 1;
      scenariosScored.add(scenarioId);
      const leaders = entries.filter((entry) => entry.rank === 1);
      for (const entry of entries) {
        present.add(entry.fwId);
        const seen = ranks.get(entry.fwId) || [];
        seen.push(entry.rank);
        ranks.set(entry.fwId, seen);
        if (entry.rank !== 1) continue;
        const bucket = leaders.length === 1 ? wins : sharedLeads;
        bucket.set(entry.fwId, (bucket.get(entry.fwId) || 0) + 1);
      }
    }
  }

  const rows = frameworks
    .filter((fw) => present.has(fw.id))
    .map((fw) => {
      const seen = ranks.get(fw.id) || [];
      return {
        fwId: fw.id,
        name: fw.name,
        ...frameworkRatio(fw.id, cells, scenarioIds, connections, frameworks),
        wins: wins.get(fw.id) || 0,
        sharedLeads: sharedLeads.get(fw.id) || 0,
        avgRank: seen.length ? round1(seen.reduce((a, b) => a + b, 0) / seen.length) : null,
        measurements: seen.length,
      };
    })
    .sort((a, b) => {
      if (a.ratio === null || b.ratio === null) return (a.ratio === null) - (b.ratio === null);
      return b.ratio - a.ratio || a.name.localeCompare(b.name);
    });

  let leader = null;
  let rank = 0;
  let position = 0;
  for (const row of rows) {
    if (row.ratio === null) {
      row.rank = null;
      continue;
    }
    position += 1;
    if (!leader || !intervalsTie(leader, row)) {
      leader = row;
      rank = position;
    }
    row.rank = rank;
  }

  return {
    rows,
    cellCount,
    baselineMissing: rows.some((row) => row.ratio === null),
    scenarioCount: scenariosScored.size,
    declaredScenarioCount: scenarioIds.length,
    unscoredScenarioIds: scenarioIds.filter((id) => !scenariosScored.has(id)),
    connectionCount: connections.length,
  };
}

export function measurementPositions(report) {
  const log = report.configuration?.positionLog;
  if (!Array.isArray(log) || log.length === 0) return null;

  const positions = new Map();
  for (const entry of log) {
    (entry.order || []).forEach((fwId, index) => {
      if (!positions.has(fwId)) positions.set(fwId, []);
      positions.get(fwId).push(index);
    });
  }
  if (positions.size === 0) return null;

  const rows = [...positions.entries()].map(([fwId, seen]) => ({
    fwId,
    positions: seen,
    meanPosition: round1(seen.reduce((a, b) => a + b, 0) / seen.length),
  }));
  const means = rows.map((r) => r.meanPosition);

  return {
    rows,
    spread: round1(Math.max(...means) - Math.min(...means)),
    balanced: (report.configuration?.runs ?? 0) % positions.size === 0,
    frameworkCount: positions.size,
  };
}

export function unresolvedRanking(rankings, scenarioIds, connections) {
  const pairs = [];
  for (const scenarioId of scenarioIds) {
    for (const conn of connections) {
      const entries = rankings[scenarioId]?.[conn] || [];
      for (let i = 0; i < entries.length - 1; i += 1) {
        if (entries[i].tiedWithNext) {
          pairs.push({ scenarioId, connection: conn, a: entries[i].fwId, b: entries[i + 1].fwId });
        }
      }
    }
  }

  const byFrameworkPair = new Map();
  for (const pair of pairs) {
    const key = [pair.a, pair.b].sort().join(' ~ ');
    byFrameworkPair.set(key, (byFrameworkPair.get(key) || 0) + 1);
  }

  return {
    count: pairs.length,
    pairs,
    tiedFrameworkPairs: [...byFrameworkPair.entries()]
      .map(([key, cells]) => ({ key, cells }))
      .sort((a, b) => b.cells - a.cells),
  };
}

function selectBaseline(frameworks) {
  const baselines = frameworks.filter((fw) => FRAMEWORKS[fw.id]?.isBaseline);
  if (baselines.length <= 1) return baselines[0] ?? null;
  const target = frameworks.find((fw) => FRAMEWORKS[fw.id]?.isTarget);
  return baselines.find((fw) => FRAMEWORKS[fw.id].runtime === FRAMEWORKS[target?.id]?.runtime) ?? baselines[0];
}

export function buildScoreboard(report, options = {}) {
  const { frameworks, failed } = collectFrameworks(report);
  const connections = collectConnections(report, frameworks);
  const scenarios = collectScenarios(report, frameworks);

  const requested = options.rankAt != null ? Number(options.rankAt) : null;
  const primaryConnection =
    requested != null && connections.includes(requested)
      ? requested
      : connections[connections.length - 1];

  const cells = {};
  for (const fw of frameworks) {
    cells[fw.id] = {};
    for (const scenario of scenarios) {
      cells[fw.id][scenario.id] = {};
      for (const conn of connections) {
        cells[fw.id][scenario.id][conn] = readCell(report.results[fw.id], scenario.id, conn);
      }
    }
  }

  const rankings = {};
  for (const scenario of scenarios) {
    rankings[scenario.id] = {};
    for (const conn of connections) {
      const entries = frameworks
        .map((fw) => {
          const cell = cells[fw.id][scenario.id][conn];
          return cell ? { fwId: fw.id, name: fw.name, ...cell } : null;
        })
        .filter(Boolean);
      rankings[scenario.id][conn] = rankEntries(entries, { seedKey: `${scenario.id}|${conn}` });
    }
  }

  const winners = {};
  for (const scenario of scenarios) {
    const top = rankings[scenario.id][primaryConnection]?.[0];
    if (top) winners[scenario.id] = { ...top, connection: primaryConnection };
  }

  const baseline = selectBaseline(frameworks);
  const overhead = {};
  for (const scenario of scenarios) {
    overhead[scenario.id] = {};
    for (const conn of connections) {
      const baseRps = baseline ? cells[baseline.id][scenario.id][conn]?.rps : null;
      const perFramework = {};
      for (const fw of frameworks) {
        const cell = cells[fw.id][scenario.id][conn];
        perFramework[fw.id] =
          cell && baseRps > 0 ? round1((1 - cell.rps / baseRps) * 100) : null;
      }
      overhead[scenario.id][conn] = perFramework;
    }
  }

  const ratios = buildRatios(cells, scenarios, connections, frameworks);
  const likeForLikeScenarioIds = scenarios.filter((s) => s.identicalOutput).map((s) => s.id);
  const equalWorkScenarioIds = scenarios.filter((s) => s.identicalOutput && s.equalWork).map((s) => s.id);
  const allScenarioIds = scenarios.map((s) => s.id);
  const headlineConnections = connections.filter((c) => c > 1);

  return {
    runId: report.runId,
    timestamp: report.timestamp,
    profile: report.profile,
    publishable: Boolean(report.publishable),
    publishableReason: report.publishableReason ?? null,
    evidenceStrength:
      report.evidenceStrength ?? ((report.configuration?.runs ?? 0) >= 8 ? 'confirmatory' : 'descriptive'),
    statisticalThreshold: report.statisticalThreshold ?? 8,
    competitorTimeouts: report.competitorTimeouts ?? null,
    git: report.git || { commit: null, dirty: null },
    tool: report.tool,
    system: report.system || {},
    configuration: report.configuration || {},
    frameworks,
    failed,
    baselineId: baseline?.id || null,
    baselineName: baseline?.name || null,
    connections,
    primaryConnection,
    scenarios,
    likeForLikeScenarioIds,
    equalWorkScenarioIds,
    cells,
    rankings,
    winners,
    overhead,
    ratios,
    aboveBaseline: findAboveBaseline(ratios, scenarios, connections, frameworks),
    ratioPerConnection: Object.fromEntries(
      connections.map((conn) => [
        conn,
        buildOverall(rankings, cells, likeForLikeScenarioIds, [conn], frameworks),
      ])
    ),
    overall: {
      likeForLike: buildOverall(rankings, cells, likeForLikeScenarioIds, headlineConnections, frameworks),
      equalWork: buildOverall(rankings, cells, equalWorkScenarioIds, headlineConnections, frameworks),
      all: buildOverall(rankings, cells, allScenarioIds, headlineConnections, frameworks),
    },
    positions: measurementPositions(report),
    resolution: unresolvedRanking(rankings, likeForLikeScenarioIds, headlineConnections),
    rateSweep: Array.isArray(report.rateSweep) ? report.rateSweep : null,
    gcSaturation: Array.isArray(report.gcSaturation) ? report.gcSaturation : null,
  };
}
