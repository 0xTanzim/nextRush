/**
 * Cross-run history.
 *
 * A trend line is only honest between runs measured the same way. A run with a
 * different framework set, connection ladder, scenario set, or load tool is not
 * on the same scale — a single-framework run has no runtime baseline to be
 * measured against and would otherwise read as a regression against a six-framework run. Such runs
 * stay in the table with the reason they were excluded, and only runs matching
 * the newest publishable run's shape feed the charts.
 */

import { isTargetFramework } from '../../catalog/frameworks.js';
import { trendChart } from './charts.js';
import { int, intervalText, table } from './format.js';
import { buildScoreboard } from './scoreboard.js';

function summarize(report) {
  const scoreboard = buildScoreboard(report);
  const target = scoreboard.overall.likeForLike.rows.find((r) => isTargetFramework(r.fwId));
  const targetRps = target
    ? scoreboard.cells[target.fwId]?.['hello-world']?.[scoreboard.primaryConnection]?.rps ?? null
    : null;

  return {
    runId: scoreboard.runId,
    profile: scoreboard.profile,
    publishable: scoreboard.publishable,
    tool: scoreboard.tool,
    primaryConnection: scoreboard.primaryConnection,
    frameworkIds: scoreboard.frameworks.map((f) => f.id).sort(),
    connections: [...scoreboard.connections],
    scenarioIds: scoreboard.scenarios.map((s) => s.id).sort(),
    overallWinner: scoreboard.overall.likeForLike.rows[0]?.name || '—',
    targetRank: target?.rank ?? null,
    targetRatio: target?.ratio ?? null,
    targetRatioLo: target?.lo ?? null,
    targetRatioHi: target?.hi ?? null,
    targetRps,
  };
}

/** Why a run cannot share a trend line with the anchor run, or null if it can. */
function incomparableReason(run, anchor) {
  if (!run.publishable) return 'not publishable';
  if (run.tool !== anchor.tool) return `different tool (${run.tool})`;
  if (run.frameworkIds.join('+') !== anchor.frameworkIds.join('+')) {
    return `different framework set (${run.frameworkIds.length})`;
  }
  if (run.connections.join('/') !== anchor.connections.join('/')) {
    return `different concurrency ladder (${run.connections.join('/')})`;
  }
  if (run.scenarioIds.join('+') !== anchor.scenarioIds.join('+')) {
    return `different scenario set (${run.scenarioIds.length})`;
  }
  return null;
}

function describeAnchor(anchor) {
  return (
    `${anchor.frameworkIds.length} framework(s), ${anchor.scenarioIds.length} scenario(s), ` +
    `connections ${anchor.connections.join('/')}, ${anchor.tool}`
  );
}

export function buildHistory(reports) {
  const runs = reports.map(summarize).sort((a, b) => a.runId.localeCompare(b.runId));
  const anchor = [...runs].reverse().find((run) => run.publishable) || runs[runs.length - 1];
  for (const run of runs) run.reason = anchor ? incomparableReason(run, anchor) : 'no anchor run';

  const comparable = runs.filter((run) => run.reason === null);
  const lines = ['# NextRush Benchmark History', ''];

  lines.push(
    `Derived from ${runs.length} stored run(s). Regenerate with \`pnpm report:history\` — no ` +
      're-measurement involved.'
  );
  lines.push('');
  if (anchor) {
    lines.push(
      `Trend lines are **anchored to \`${anchor.runId}\`** (${describeAnchor(anchor)}). ` +
        'A run measured differently is listed below but not plotted — its score is not on the ' +
        'same scale.'
    );
    lines.push('');
  }

  lines.push(
    ...table(
      ['Run', 'Profile', 'Tool', 'Frameworks', 'Overall winner', 'NextRush rank', 'NextRush ratio (95% CI)', 'Hello World RPS', 'Comparable'],
      runs.map((run) => [
        `\`${run.runId}\``,
        run.profile,
        run.tool,
        run.frameworkIds.length,
        run.overallWinner,
        run.targetRank ? `#${run.targetRank}` : '—',
        run.targetRatio !== null
          ? `${run.targetRatio.toFixed(3)} (${intervalText({
              ratio: run.targetRatio,
              lo: run.targetRatioLo,
              hi: run.targetRatioHi,
              resolved: run.targetRatioLo !== null,
            })})`
          : '—',
        run.targetRps ? `${int(run.targetRps)} @${run.primaryConnection}c` : '—',
        run.reason === null ? '✓' : `✗ ${run.reason}`,
      ])
    )
  );
  lines.push('');

  const scoreTrend = trendChart(
    comparable
      .filter((run) => run.targetRatio !== null)
      .map((run) => ({
        runId: run.runId.slice(0, 16),
        value: Math.round(run.targetRatio * 1000) / 1000,
      })),
    {
      title: 'NextRush throughput ratio to runtime baseline',
      yTitle: 'Ratio (baseline = 1)',
      digits: 3,
      yMax: Math.max(1, Math.ceil(Math.max(...comparable.map((run) => run.targetRatio ?? 0)) * 10) / 10),
    }
  );
  if (scoreTrend) {
    lines.push('## Throughput ratio trend', '');
    lines.push(
      'Geometric mean of NextRush throughput relative to the raw baseline of its runtime, so the ' +
        'line stays readable if the scenario count changes within the anchored shape.'
    );
    lines.push('', scoreTrend, '');
  }

  const rpsTrend = trendChart(
    comparable
      .filter((run) => run.targetRps)
      .map((run) => ({ runId: run.runId.slice(0, 16), value: run.targetRps })),
    { title: 'NextRush Hello World RPS', yTitle: 'Requests/sec' }
  );
  if (rpsTrend) {
    lines.push(`## Throughput trend — Hello World @ ${anchor.primaryConnection} connections`, '');
    lines.push(
      'Same hardware assumption as any trend: a machine change invalidates the comparison even ' +
        'when the configuration matches.'
    );
    lines.push('', rpsTrend, '');
  }

  if (comparable.length < 2) {
    lines.push(
      '> Not enough comparable runs to plot a trend yet. Two runs with the same frameworks, ' +
        'scenarios, connection ladder and tool are needed.'
    );
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}
