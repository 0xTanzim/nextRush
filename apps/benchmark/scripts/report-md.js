import { getScenario } from '../catalog/scenarios.js';
import { log, logHeader } from '../src/core/logging.js';
import { toCsv } from '../src/report/csv.js';
import { buildReadmeTables } from '../src/report/readme-tables.js';
import { buildScoreboard } from '../src/report/scoreboard.js';
import {
  efficiencySection,
  headerSection,
  methodologySection,
  rawResultsSection,
  resourcesSection,
} from '../src/report/sections-detail.js';
import {
  deviationsSection,
  workManifestSection,
  frameworksSection,
  loadConfigurationSection,
  scenariosSection,
  singleFrameworkNotice,
  systemSection,
} from '../src/report/sections-metadata.js';
import {
  latencySection,
  perScenarioSections,
} from '../src/report/sections-per-scenario.js';
import { scoreboardSection } from '../src/report/sections-scoreboard.js';
import { winnersSection } from '../src/report/sections-winners.js';

export function generateMarkdownReport(report, options = {}) {
  const scoreboard = buildScoreboard(report, options);
  const context = { singleRun: (report.configuration?.runs ?? 1) < 2 };
  const ranked = scoreboard.frameworks.length > 1;

  const lines = [
    ...headerSection(scoreboard),
    ...systemSection(scoreboard),
    ...loadConfigurationSection(scoreboard),
    ...frameworksSection(scoreboard, options),
    ...deviationsSection(scoreboard),
    ...workManifestSection(scoreboard),
    ...scenariosSection(scoreboard),
    ...(ranked ? scoreboardSection(scoreboard) : singleFrameworkNotice(scoreboard)),
    ...(ranked ? winnersSection(scoreboard) : []),
    ...perScenarioSections(scoreboard, context),
    ...latencySection(scoreboard),
    ...resourcesSection(scoreboard),
    ...efficiencySection(scoreboard),
    ...rawResultsSection(scoreboard, context),
    ...methodologySection(scoreboard, context),
  ];

  return lines.join('\n');
}

export function generateArtifacts(report, options = {}) {
  const scoreboard = buildScoreboard(report, options);

  return {
    'REPORT.md': generateMarkdownReport(report, options),
    'README-TABLES.md': buildReadmeTables(scoreboard),
    'results.csv': toCsv(scoreboard),
    'scoreboard.json': `${JSON.stringify(toScoreboardJson(scoreboard), null, 2)}\n`,
  };
}

function toScoreboardJson(scoreboard) {
  return {
    runId: scoreboard.runId,
    timestamp: scoreboard.timestamp,
    profile: scoreboard.profile,
    publishable: scoreboard.publishable,
    tool: scoreboard.tool,
    primaryConnection: scoreboard.primaryConnection,
    connections: scoreboard.connections,
    frameworks: scoreboard.frameworks.map((f) => ({ id: f.id, name: f.name })),
    likeForLikeScenarioIds: scoreboard.likeForLikeScenarioIds,
    overall: scoreboard.overall,
    scoring: {
      metric: 'geometric mean of per-cell mean-throughput ratio to the runtime baseline',
      interval: '95% percentile bootstrap over per-run throughput',
      resamples: 2000,
      tie: 'intervals overlap, or fewer than two runs per cell',
    },
    ratios: scoreboard.ratios,
    ratioPerConnection: scoreboard.ratioPerConnection,
    positions: scoreboard.positions,
    resolution: scoreboard.resolution,
    winners: Object.fromEntries(
      Object.entries(scoreboard.winners).map(([scenarioId, winner]) => [
        scenarioId,
        { fwId: winner.fwId, name: winner.name, rps: winner.rps, connection: winner.connection },
      ])
    ),
    rankings: scoreboard.rankings,
    system: scoreboard.system,
  };
}

export function printSummaryTable(allResults) {
  logHeader('Summary');
  for (const [fwId, fw] of Object.entries(allResults)) {
    if (fw.error) {
      log(`  ${(fw.framework || fwId).padEnd(20)} ERROR: ${fw.error}`);
      continue;
    }
    const scenario = fw.scenarios['hello-world'] || fw.scenarios[Object.keys(fw.scenarios)[0]];
    if (!scenario) continue;

    const levels = Object.keys(scenario.concurrencyResults);
    const highest = levels[levels.length - 1];
    const result = scenario.concurrencyResults[highest];
    if (!result) continue;

    const rps = Math.round(result.stats.mean).toLocaleString('en-US');
    log(
      `  ${fw.framework.padEnd(20)} ${rps.padStart(10)} RPS @${highest}c    ` +
        `Memory: ${fw.memory?.rssPeak || 'N/A'}`
    );
  }
}

export { getScenario };
