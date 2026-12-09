import { toCsv } from './csv.js';
import { buildReadmeTables } from './readme-tables.js';
import { DEFAULT_BOOTSTRAP_SAMPLES } from './ratio.js';
import {
  efficiencySection,
  headerSection,
  methodologySection,
  rawResultsSection,
  resourcesSection,
} from './sections-detail.js';
import {
  deviationsSection,
  frameworksSection,
  loadConfigurationSection,
  scenariosSection,
  singleFrameworkNotice,
  systemSection,
  workManifestSection,
} from './sections-metadata.js';
import { latencySection, perScenarioSections } from './sections-per-scenario.js';
import { scoreboardSection } from './sections-scoreboard.js';
import { winnersSection } from './sections-winners.js';

export const REPORT_SECTIONS = [];
export const REPORT_ARTIFACTS = [];

function validateSection(section) {
  if (typeof section?.id !== 'string' || section.id === '' || typeof section.build !== 'function') {
    throw new Error('Report section must provide { id, build(scoreboard, context, options) }');
  }
  if (REPORT_SECTIONS.some((existing) => existing.id === section.id)) {
    throw new Error(`Report section "${section.id}" is already registered`);
  }
}

export function registerReportSection(section, { before = null, after = null } = {}) {
  validateSection(section);
  const anchor = before ?? after;
  if (anchor === null) {
    REPORT_SECTIONS.push(section);
    return;
  }
  const index = REPORT_SECTIONS.findIndex((existing) => existing.id === anchor);
  if (index === -1) {
    throw new Error(`Cannot place report section "${section.id}": no section "${anchor}" is registered`);
  }
  REPORT_SECTIONS.splice(before === null ? index + 1 : index, 0, section);
}

export function unregisterReportSection(id) {
  const index = REPORT_SECTIONS.findIndex((section) => section.id === id);
  if (index !== -1) REPORT_SECTIONS.splice(index, 1);
}

export function registerReportArtifact(artifact) {
  if (typeof artifact?.file !== 'string' || artifact.file === '' || typeof artifact.build !== 'function') {
    throw new Error('Report artifact must provide { file, build(scoreboard, report, options) }');
  }
  if (REPORT_ARTIFACTS.some((existing) => existing.file === artifact.file)) {
    throw new Error(`Report artifact "${artifact.file}" is already registered`);
  }
  REPORT_ARTIFACTS.push(artifact);
}

export function unregisterReportArtifact(file) {
  const index = REPORT_ARTIFACTS.findIndex((artifact) => artifact.file === file);
  if (index !== -1) REPORT_ARTIFACTS.splice(index, 1);
}

export function renderSections(scoreboard, context, options) {
  return REPORT_SECTIONS.filter((section) => section.when?.(context) ?? true).flatMap((section) =>
    section.build(scoreboard, context, options)
  );
}

export function renderReportMarkdown(scoreboard, report, options = {}) {
  const context = {
    singleRun: (report.configuration?.runs ?? 1) < 2,
    ranked: scoreboard.frameworks.length > 1,
  };
  return renderSections(scoreboard, context, options).join('\n');
}

export function toScoreboardJson(scoreboard) {
  return {
    runId: scoreboard.runId,
    timestamp: scoreboard.timestamp,
    profile: scoreboard.profile,
    publishable: scoreboard.publishable,
    ...(scoreboard.competitorTimeouts ? { competitorTimeouts: scoreboard.competitorTimeouts } : {}),
    tool: scoreboard.tool,
    primaryConnection: scoreboard.primaryConnection,
    connections: scoreboard.connections,
    frameworks: scoreboard.frameworks.map((f) => ({ id: f.id, name: f.name })),
    likeForLikeScenarioIds: scoreboard.likeForLikeScenarioIds,
    overall: scoreboard.overall,
    scoring: {
      metric: 'geometric mean of per-cell mean-throughput ratio to the runtime baseline',
      interval: '95% percentile bootstrap over per-run throughput',
      resamples: DEFAULT_BOOTSTRAP_SAMPLES,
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

const BUILT_IN_SECTIONS = [
  { id: 'header', build: (sb) => headerSection(sb) },
  { id: 'system', build: (sb) => systemSection(sb) },
  { id: 'load-configuration', build: (sb) => loadConfigurationSection(sb) },
  { id: 'frameworks', build: (sb, _context, options) => frameworksSection(sb, options) },
  { id: 'deviations', build: (sb) => deviationsSection(sb) },
  { id: 'work-manifest', build: (sb) => workManifestSection(sb) },
  { id: 'scenarios', build: (sb) => scenariosSection(sb) },
  {
    id: 'scoreboard',
    build: (sb, { ranked }) => (ranked ? scoreboardSection(sb) : singleFrameworkNotice(sb)),
  },
  { id: 'winners', when: ({ ranked }) => ranked, build: (sb) => winnersSection(sb) },
  { id: 'per-scenario', build: (sb, context) => perScenarioSections(sb, context) },
  { id: 'latency', build: (sb) => latencySection(sb) },
  { id: 'resources', build: (sb) => resourcesSection(sb) },
  { id: 'efficiency', build: (sb) => efficiencySection(sb) },
  { id: 'raw-results', build: (sb, context) => rawResultsSection(sb, context) },
  { id: 'methodology', build: (sb, context) => methodologySection(sb, context) },
];

for (const section of BUILT_IN_SECTIONS) registerReportSection(section);

registerReportArtifact({ file: 'REPORT.md', build: renderReportMarkdown });
registerReportArtifact({ file: 'README-TABLES.md', build: (sb) => buildReadmeTables(sb) });
registerReportArtifact({ file: 'results.csv', build: (sb) => toCsv(sb) });
registerReportArtifact({ file: 'scoreboard.json', build: (sb) => `${JSON.stringify(toScoreboardJson(sb), null, 2)}\n` });
