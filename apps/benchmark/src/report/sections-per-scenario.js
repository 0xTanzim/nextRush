import {
  LINE_PALETTE,
  concurrencyScalingChart,
  latencyChart,
  scenarioRpsChart,
  throughputLatencyQuadrant,
} from './charts.js';
import { delta, fairnessTag, int, intervalText, rankLabel, ratioText, rps, sharesRank, table } from './format.js';

function scalingLegend(scoreboard, scenarioId) {
  const series = scoreboard.frameworks.filter((fw) =>
    scoreboard.connections.some((conn) => scoreboard.cells[fw.id]?.[scenarioId]?.[conn])
  );
  return table(
    ['Line color', 'Framework'],
    series.map((fw, i) => [LINE_PALETTE[i % LINE_PALETTE.length], fw.name])
  );
}

function scenarioMatrix(scoreboard, scenario, singleRun) {
  const header = ['Framework', ...scoreboard.connections.map((c) => `${c}c — RPS`), 'Non-2xx'];

  const rows = scoreboard.frameworks.map((fw) => {
    const cells = scoreboard.connections.map((conn) => {
      const cell = scoreboard.cells[fw.id][scenario.id][conn];
      return `${rps(cell, singleRun)}${cell?.invalid ? ' ⚠️' : ''}`;
    });
    const nonOkValues = scoreboard.connections
      .map((conn) => scoreboard.cells[fw.id][scenario.id][conn]?.nonOk)
      .filter((v) => typeof v === 'number' && Number.isFinite(v));
    const nonOk = nonOkValues.length > 0 ? nonOkValues.reduce((n, v) => n + v, 0) : null;
    return [fw.name, ...cells, int(nonOk)];
  });

  return table(header, rows);
}

function podium(scoreboard, scenario, singleRun) {
  const ranked = scoreboard.rankings[scenario.id][scoreboard.primaryConnection];
  const overhead = scoreboard.overhead[scenario.id][scoreboard.primaryConnection];
  const ratios = scoreboard.ratios[scenario.id][scoreboard.primaryConnection];

  return table(
    ['Rank', 'Framework', 'RPS', 'CV%', 'p50', 'p95', 'p99', 'p99.9', scoreboard.baselineName ? `vs ${scoreboard.baselineName}` : 'vs baseline', 'Ratio', '95% CI'],
    ranked.map((entry) => [
      `${rankLabel(entry.rank, sharesRank(ranked, entry))}${entry.tiedWithNext ? ' ≈' : ''}`,
      entry.fwId === scoreboard.baselineId ? `${entry.name} *(baseline)*` : entry.name,
      rps(entry, singleRun),
      `${entry.cv}%`,
      entry.p50 || 'N/A',
      entry.p95 || 'N/A',
      entry.p99 || 'N/A',
      entry.p999 || 'N/A',
      delta(overhead[entry.fwId]),
      ratioText(ratios[entry.fwId]),
      intervalText(ratios[entry.fwId]),
    ])
  );
}

export function perScenarioSections(scoreboard, { singleRun }) {
  const ranked = scoreboard.frameworks.length > 1;
  const lines = [ranked ? '## Per-scenario rankings' : '## Per-scenario results', ''];
  lines.push(
    ranked
      ? `Ranked at **${scoreboard.primaryConnection} connections** — the throughput regime. ` +
          'Every concurrency level is in the collapsed matrix under each scenario.'
      : `Headline figures are at **${scoreboard.primaryConnection} connections**; every ` +
          'concurrency level is in the collapsed matrix under each scenario.'
  );
  lines.push('');

  scoreboard.scenarios.forEach((scenario, index) => {
    lines.push(
      `### ${index + 1}. ${scenario.name} — \`${scenario.id}\` · ${fairnessTag(scenario.identicalOutput)}`
    );
    lines.push('');
    if (scenario.description) {
      lines.push(`_${scenario.description}_`);
      lines.push('');
    }

    if ((scoreboard.rankings[scenario.id][scoreboard.primaryConnection] || []).length === 0) {
      lines.push('No data for this scenario in this run.');
      lines.push('');
      return;
    }

    lines.push(...podium(scoreboard, scenario, singleRun));
    lines.push('');

    const chart = scenarioRpsChart(scoreboard, scenario.id, scoreboard.primaryConnection);
    if (chart) {
      lines.push(chart, '');
    }

    lines.push('<details>');
    lines.push(`<summary>All concurrency levels — ${scenario.name}</summary>`);
    lines.push('');
    lines.push(...scenarioMatrix(scoreboard, scenario, singleRun));
    lines.push('');
    const scaling = concurrencyScalingChart(scoreboard, scenario.id);
    if (scaling) {
      lines.push(scaling, '', ...scalingLegend(scoreboard, scenario.id), '');
    }
    lines.push('</details>');
    lines.push('');
  });

  return lines;
}

export function latencySection(scoreboard) {
  const conn = scoreboard.primaryConnection;
  const lines = [`## Latency @ ${conn} connections`, ''];

  lines.push(
    ...table(
      ['Framework (p99)', ...scoreboard.scenarios.map((s) => s.name)],
      scoreboard.frameworks.map((fw) => [
        fw.name,
        ...scoreboard.scenarios.map((s) => scoreboard.cells[fw.id][s.id][conn]?.p99 || '—'),
      ])
    )
  );
  lines.push('');

  const chart = latencyChart(scoreboard, scoreboard.scenarios[0]?.id, conn);
  if (chart) {
    lines.push(chart, '');
  }

  const quadrant = throughputLatencyQuadrant(scoreboard, scoreboard.scenarios[0]?.id, conn);
  if (quadrant) {
    lines.push('### Throughput against latency', '');
    lines.push(
      'Positions are relative to the frameworks in this run — the axes are normalized to the ' +
        "run's own minimum and maximum, so a point moving between runs means the field changed, " +
        'not that absolute performance did.'
    );
    lines.push('', quadrant, '');
  }

  if (Array.isArray(scoreboard.rateSweep) && scoreboard.rateSweep.length > 0) {
    lines.push('### Latency vs RPS Curve (Open-Loop `--rate-sweep`)', '');
    lines.push(
      'Measured separately via `oha` open-loop pacing (coordinated-omission corrected) across offered rates. Invalid points are retained for diagnosis and excluded from capacity conclusions.',
      ''
    );
    lines.push(
      ...table(
        ['Framework', 'Scenario', 'Offered RPS', 'Achieved RPS', 'Goodput', 'Latency basis', 'p50', 'p95', 'p99', 'p99.9', 'Non-2xx', 'Valid'],
        scoreboard.rateSweep.map((row) => [
          row.framework || row.frameworkId,
          row.scenarioId,
          int(row.offeredRps),
          typeof row.achievedRps === 'number' && Number.isFinite(row.achievedRps) ? int(Math.round(row.achievedRps)) : 'unavailable',
          typeof row.goodputRps === 'number' && Number.isFinite(row.goodputRps)
            ? int(Math.round(row.goodputRps))
            : row.goodputStatus ?? 'unavailable',
          row.latencyBasis ?? 'scheduled_start_corrected',
          row.p50 || 'N/A',
          row.p95 || 'N/A',
          row.p99 || 'N/A',
          row.p999 || 'N/A',
          typeof row.nonOk === 'number' && Number.isFinite(row.nonOk) ? int(row.nonOk) : 'unavailable',
          row.valid === false ? `invalid (${row.invalidReason ?? 'see raw'})` : row.valid === true ? 'valid' : 'unknown',
        ])
      ),
      ''
    );
  }
  return lines;
}
