import { getScenario } from '../catalog/scenarios.js';
import { log, logHeader } from '../src/core/logging.js';
import { buildScoreboard } from '../src/report/scoreboard.js';
import { REPORT_ARTIFACTS, renderReportMarkdown } from '../src/report/report-registry.js';

export function generateMarkdownReport(report, options = {}) {
  return renderReportMarkdown(buildScoreboard(report, options), report, options);
}

export function generateArtifacts(report, options = {}) {
  const scoreboard = buildScoreboard(report, options);
  return Object.fromEntries(
    REPORT_ARTIFACTS.map((artifact) => [artifact.file, artifact.build(scoreboard, report, options)])
  );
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

    if (!result.stats || typeof result.stats.mean !== 'number') {
      log(
        `  ${(fw.framework || fwId).padEnd(20)} ${'INVALID'.padStart(10)}     @${highest}c    ` +
          `Memory: ${fw.memory?.rssPeak || 'N/A'}`
      );
      continue;
    }

    const rps = Math.round(result.stats.mean).toLocaleString('en-US');
    log(
      `  ${fw.framework.padEnd(20)} ${rps.padStart(10)} RPS @${highest}c    ` +
        `Memory: ${fw.memory?.rssPeak || 'N/A'}`
    );
  }
}

export { getScenario };
