import { FRAMEWORKS } from '../../catalog/frameworks.js';
import { SCENARIOS, getScenario } from '../../catalog/scenarios.js';
import {
  MAX_CLIENT_CPU_BUSY_PCT,
  MAX_STEAL_PCT,
  aggregateLatency,
  computeStats,
  filterValidRuns,
  median,
  partitionSaturatedRuns,
} from '../core/stats.js';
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
  return {
    cpuAvgPct: Math.round(median(usable.map((r) => r.cpuAvgPct)) * 10) / 10,
    rssPeakBytes: median(usable.map((r) => r.rssPeakBytes)),
    runs: usable.length,
  };
}

function readCell(fwResult, scenarioId, conn) {
  const result = fwResult.scenarios?.[scenarioId]?.concurrencyResults?.[conn];
  if (!result) return null;

  const allRuns = result.runs || [];
  const scenario = getScenario(scenarioId) ?? { id: scenarioId };
  const { valid } = filterValidRuns(scenario, allRuns);
  const pinned = allRuns.some((r) => 'clientCpu' in r);
  const { usable, saturatedExcluded, unrecordedExcluded } = partitionSaturatedRuns(
    valid,
    pinned,
    MAX_CLIENT_CPU_BUSY_PCT,
    MAX_STEAL_PCT
  );
  if (usable.length === 0) return null;
  const excludedRuns = saturatedExcluded + unrecordedExcluded;
  const useUsable = excludedRuns > 0;
  const runs = useUsable ? usable : allRuns;
  const stats = useUsable ? computeStats(usable.map((r) => r.rps)) : result.stats;
  if (typeof stats?.mean !== 'number') return null;
  const latency = useUsable ? aggregateLatency(usable) : result.latency;

  const perfRuns = runs.map((r) => r.perf).filter(Boolean);
  const perf = perfRuns.length
    ? {
        ipc: round1((perfRuns.reduce((s, p) => s + (p.ipc || 0), 0) / perfRuns.length) * 10) / 10,
        cyclesPerReq: Math.round(perfRuns.reduce((s, p) => s + (p.cyclesPerReq || 0), 0) / perfRuns.length),
        cacheMisses: Math.round(perfRuns.reduce((s, p) => s + (p.cacheMisses || 0), 0) / perfRuns.length),
        instructions: Math.round(perfRuns.reduce((s, p) => s + (p.instructions || 0), 0) / perfRuns.length),
      }
    : null;

  return {
    rps: stats.mean,
    values: Array.isArray(stats.values) ? stats.values : [],
    stddev: stats.stddev || 0,
    cv: stats.cv || 0,
    p50: latency?.p50 || runs[0]?.latency?.p50 || 'N/A',
    p75: latency?.p75 || runs[0]?.latency?.p75 || 'N/A',
    p90: latency?.p90 || runs[0]?.latency?.p90 || 'N/A',
    p95: latency?.p95 || runs[0]?.latency?.p95 || 'N/A',
    p99: latency?.p99 || runs[0]?.latency?.p99 || 'N/A',
    p999: latency?.p999 || runs[0]?.latency?.p999 || 'N/A',
    nonOk: runs.reduce((n, r) => n + (r.errors?.nonOk || 0), 0),
    validRuns: useUsable ? usable.length : (result.validRuns ?? runs.length),
    saturatedExcludedRuns: excludedRuns,
    invalid: Boolean(result.invalid),
    resources: cellResources(runs),
    ...(perf ? { perf } : {}),
  };
}

function summarizeFrameworkPerf(fw) {
  const allRuns = [];
  for (const scenario of Object.values(fw.scenarios || {})) {
    for (const connRes of Object.values(scenario.concurrencyResults || {})) {
      const runs = connRes.runs || (connRes.run ? [connRes.run] : []);
      allRuns.push(...runs);
    }
  }
  const pinned = allRuns.some((r) => 'clientCpu' in r);
  const { usable } = partitionSaturatedRuns(allRuns, pinned, MAX_CLIENT_CPU_BUSY_PCT, MAX_STEAL_PCT);
  const samples = usable.map((r) => r.perf).filter(Boolean);
  if (samples.length === 0) return null;
  const avg = (key) => samples.reduce((s, p) => s + (p[key] || 0), 0) / samples.length;
  const sum = (key) => samples.reduce((s, p) => s + (p[key] || 0), 0);
  return {
    samples: samples.length,
    ipc: Math.round(avg('ipc') * 100) / 100,
    cyclesPerReq: Math.round(avg('cyclesPerReq')),
    instructions: Math.round(sum('instructions')),
    cacheMisses: Math.round(sum('cacheMisses')),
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
      serverPinCores: fw.serverPinCores || null,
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

  let saturatedExcludedRuns = 0;
  for (const byScenario of Object.values(cells)) {
    for (const byConn of Object.values(byScenario)) {
      for (const cell of Object.values(byConn)) {
        saturatedExcludedRuns += cell?.saturatedExcludedRuns || 0;
      }
    }
  }

  return {
    runId: report.runId,
    timestamp: report.timestamp,
    profile: report.profile,
    publishable: Boolean(report.publishable),
    publishableReason: report.publishableReason ?? null,
    competitorTimeouts: report.competitorTimeouts ?? null,
    saturatedExcludedRuns,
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
