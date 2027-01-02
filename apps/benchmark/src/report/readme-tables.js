/**
 * Copy-paste tables for package READMEs and the docs site.
 *
 * npm renders no Mermaid, so this artifact is deliberately chart-free — the rich
 * charts live in REPORT.md (GitHub) and the docs site.
 */

import { FRAMEWORKS } from '../../catalog/frameworks.js';
import { fairnessTag, int, intervalText, rankLabel, ratioText, sharesRank, table } from './format.js';

export function formatIsolationLabel(configuration, system) {
  if (configuration?.topology === 'two-machine') {
    return `two-machine (${configuration.placementStrength || 'isolated'})`;
  }
  return configuration?.pinCores ? `server cores ${configuration.pinCores}` : system?.cpuPinning || 'off';
}

function runtimeFooterLabel(scoreboard) {
  const runtimes = new Set(scoreboard.frameworks.map((fw) => FRAMEWORKS[fw.id]?.runtime).filter(Boolean));
  const parts = [];
  if (runtimes.has('bun') && !runtimes.has('node')) {
    parts.push(`Bun ${scoreboard.system.bunVersion || '?'}`);
  } else if (runtimes.has('bun') && runtimes.has('node')) {
    parts.push(`Node ${scoreboard.system.nodeVersion || '?'}`);
    parts.push(`Bun ${scoreboard.system.bunVersion || '?'}`);
  } else {
    parts.push(`Node ${scoreboard.system.nodeVersion || '?'}`);
  }
  return parts.join(' · ');
}

export function buildReadmeTables(scoreboard) {
  const lines = [];
  const { likeForLike } = scoreboard.overall;

  lines.push('<!-- Generated from results.json — do not hand-edit. -->');
  lines.push(`<!-- Run ${scoreboard.runId} · profile ${scoreboard.profile} · ${scoreboard.tool} -->`);
  lines.push('');
  lines.push('### Overall benchmark score');
  lines.push('');
  lines.push(
    `${likeForLike.scenarioCount} like-for-like scenarios × ${likeForLike.connectionCount} ` +
      `concurrency levels × ${scoreboard.frameworks.length} frameworks. Score is the geometric mean ` +
      'of throughput relative to the baseline of the same runtime (baseline = 1.000), with a 95% ' +
      'bootstrap interval. Entries with overlapping intervals share a rank.'
  );
  lines.push('');
  lines.push(
    ...table(
      ['Rank', 'Framework', 'Ratio', '95% CI', 'Wins'],
      likeForLike.rows.map((row) => [
        rankLabel(row.rank, sharesRank(likeForLike.rows, row)),
        row.name,
        ratioText(row),
        intervalText(row),
        row.wins,
      ])
    )
  );
  lines.push('');

  lines.push(`### Scenario winners @ ${scoreboard.primaryConnection} connections`);
  lines.push('');
  lines.push(
    ...table(
      ['Scenario', 'Winner', 'RPS', 'p99', 'Fairness'],
      scoreboard.scenarios.map((scenario) => {
        const top = scoreboard.rankings[scenario.id][scoreboard.primaryConnection]?.[0];
        return [
          scenario.name,
          top ? top.name : '—',
          top ? int(top.rps) : '—',
          top?.p99 || '—',
          fairnessTag(scenario.identicalOutput),
        ];
      })
    )
  );
  lines.push('');
  const isolationLabel =
    scoreboard.configuration?.topology === 'two-machine'
      ? formatIsolationLabel(scoreboard.configuration, scoreboard.system)
      : `CPU pinning ${scoreboard.system.cpuPinning || 'off'}`;
  lines.push(
    `Measured on ${scoreboard.system.cpuModel || 'unknown CPU'} · ${runtimeFooterLabel(scoreboard)} · ${scoreboard.tool} ` +
      `${scoreboard.system.toolVersion || ''} · ${isolationLabel}.`
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}
