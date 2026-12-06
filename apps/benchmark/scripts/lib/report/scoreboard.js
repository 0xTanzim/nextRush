import { FRAMEWORKS } from '../../../config/frameworks.js';
import { SCENARIOS, getScenario } from '../../../config/scenarios.js';

export const POINTS_FOR_LAST_PLACE = 1;

const round1 = (n) => Math.round(n * 10) / 10;

export function pointsForRank(rank, count) {
  return count - (rank - 1) + (POINTS_FOR_LAST_PLACE - 1);
}

export function rankEntries(entries) {
  const sorted = [...entries].sort((a, b) => b.rps - a.rps);
  const count = sorted.length;
  const ranks = new Map();

  const initial = sorted.map((entry, index) => {
    const prev = sorted[index - 1];
    const next = sorted[index + 1];
    const rank = prev && prev.rps === entry.rps ? ranks.get(prev) : index + 1;
    ranks.set(entry, rank);

    return {
      ...entry,
      rank,
      points: pointsForRank(rank, count),
      withinNoiseOfNext: next
        ? entry.rps - next.rps < (entry.stddev || 0) + (next.stddev || 0)
        : false,
    };
  });

  for (let index = 0; index < initial.length - 1; index += 1) {
    const entry = initial[index];
    const next = initial[index + 1];
    if (!entry.withinNoiseOfNext || entry.rank === next.rank) continue;

    const sharedRank = entry.rank;
    const sharedPoints = round1((entry.points + next.points) / 2);
    entry.rank = sharedRank;
    entry.points = sharedPoints;
    next.rank = sharedRank;
    next.points = sharedPoints;
  }

  return initial;
}

function readCell(fwResult, scenarioId, conn) {
  const result = fwResult.scenarios?.[scenarioId]?.concurrencyResults?.[conn];
  if (!result || typeof result.stats?.mean !== 'number') return null;

  const runs = result.runs || [];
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
    rps: result.stats.mean,
    stddev: result.stats.stddev || 0,
    cv: result.stats.cv || 0,
    p50: result.latency?.p50 || runs[0]?.latency?.p50 || 'N/A',
    p99: result.latency?.p99 || runs[0]?.latency?.p99 || 'N/A',
    nonOk: runs.reduce((n, r) => n + (r.errors?.nonOk || 0), 0),
    validRuns: result.validRuns ?? runs.length,
    invalid: Boolean(result.invalid),
    ...(perf ? { perf } : {}),
  };
}

function summarizeFrameworkPerf(fw) {
  const samples = [];
  for (const scenario of Object.values(fw.scenarios || {})) {
    for (const connRes of Object.values(scenario.concurrencyResults || {})) {
      const runs = connRes.runs || (connRes.run ? [connRes.run] : []);
      for (const r of runs) {
        if (r?.perf) samples.push(r.perf);
      }
    }
  }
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
      workNotes: config?.workNotes ?? null,
      order: SCENARIOS.findIndex((s) => s.id === id),
    };
  });
}

function sumPoints(rankings, scenarioIds, connections) {
  const totals = new Map();
  const wins = new Map();
  const ranks = new Map();

  for (const scenarioId of scenarioIds) {
    for (const conn of connections) {
      for (const entry of rankings[scenarioId]?.[conn] || []) {
        totals.set(entry.fwId, (totals.get(entry.fwId) || 0) + entry.points);
        if (entry.rank === 1) wins.set(entry.fwId, (wins.get(entry.fwId) || 0) + 1);
        const seen = ranks.get(entry.fwId) || [];
        seen.push(entry.rank);
        ranks.set(entry.fwId, seen);
      }
    }
  }
  return { totals, wins, ranks };
}

function buildOverall(rankings, scenarioIds, connections, frameworks) {
  const { totals, wins, ranks } = sumPoints(rankings, scenarioIds, connections);

  let maxPoints = 0;
  const scenariosScored = new Set();
  for (const scenarioId of scenarioIds) {
    for (const conn of connections) {
      const entries = rankings[scenarioId]?.[conn] || [];
      if (entries.length === 0) continue;
      maxPoints += entries.length;
      scenariosScored.add(scenarioId);
    }
  }

  const rows = frameworks
    .filter((fw) => totals.has(fw.id))
    .map((fw) => {
      const seen = ranks.get(fw.id) || [];
      return {
        fwId: fw.id,
        name: fw.name,
        points: totals.get(fw.id) || 0,
        wins: wins.get(fw.id) || 0,
        avgRank: seen.length ? round1(seen.reduce((a, b) => a + b, 0) / seen.length) : null,
        measurements: seen.length,
      };
    })
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.avgRank - b.avgRank);

  rows.forEach((row, index) => {
    const prev = rows[index - 1];
    row.rank = prev && prev.points === row.points ? prev.rank : index + 1;
  });

  return {
    rows,
    maxPoints,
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
        if (entries[i].withinNoiseOfNext) {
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
      rankings[scenario.id][conn] = rankEntries(entries);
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

  const likeForLikeScenarioIds = scenarios.filter((s) => s.identicalOutput).map((s) => s.id);
  const allScenarioIds = scenarios.map((s) => s.id);
  const headlineConnections = connections.filter((c) => c > 1);

  return {
    runId: report.runId,
    timestamp: report.timestamp,
    profile: report.profile,
    publishable: Boolean(report.publishable),
    publishableReason: report.publishableReason ?? null,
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
    cells,
    rankings,
    winners,
    overhead,
    pointsPerConnection: Object.fromEntries(
      connections.map((conn) => [
        conn,
        buildOverall(rankings, likeForLikeScenarioIds, [conn], frameworks),
      ])
    ),
    overall: {
      likeForLike: buildOverall(rankings, likeForLikeScenarioIds, headlineConnections, frameworks),
      all: buildOverall(rankings, allScenarioIds, headlineConnections, frameworks),
    },
    positions: measurementPositions(report),
    resolution: unresolvedRanking(rankings, likeForLikeScenarioIds, headlineConnections),
  };
}
