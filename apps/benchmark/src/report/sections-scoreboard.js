/**
 * The overall score.
 *
 * Only `identicalOutput` scenarios feed the headline number. `middleware-stack` and
 * `error-handling` exercise each framework's own idiomatic mechanism, so blending
 * them in would present a mechanism difference as a performance difference; they
 * get a separate, labelled table.
 */

import { isTargetFramework } from '../../catalog/frameworks.js';
import { overallRatioChart, scenarioProfileRadar } from './charts.js';
import { intervalText, rankLabel, ratioText, sharesRank, table } from './format.js';

function overallTable(overall, scoreboard, { perConnection = false } = {}) {
  const conns = scoreboard.connections;
  const header = ['Rank', 'Framework', 'Ratio', '95% CI', 'Wins', 'Shared leads', 'Avg rank'];
  if (perConnection) header.push(...conns.map((c) => `@${c}c`));

  const rows = overall.rows.map((row) => {
    const cells = [
      rankLabel(row.rank, sharesRank(overall.rows, row)),
      row.fwId === scoreboard.baselineId ? `${row.name} *(baseline)*` : row.name,
      `**${ratioText(row)}**`,
      intervalText(row),
      row.wins,
      row.sharedLeads,
      row.avgRank ?? '—',
    ];
    if (perConnection) {
      for (const conn of conns) {
        const perConn = scoreboard.ratioPerConnection[conn].rows.find((r) => r.fwId === row.fwId);
        cells.push(perConn ? ratioText(perConn) : '—');
      }
    }
    return cells;
  });

  return table(header, rows);
}

function sensitivityLines(scoreboard) {
  const { likeForLike, equalWork } = scoreboard.overall;
  if (!equalWork || !scoreboard.equalWorkScenarioIds) return [];
  const excluded = scoreboard.likeForLikeScenarioIds.filter((id) => !scoreboard.equalWorkScenarioIds.includes(id));
  if (excluded.length === 0 || equalWork.rows.length === 0) return [];

  const order = (overall) => overall.rows.map((row) => row.fwId).join('>');
  const sameOrder = order(likeForLike) === order(equalWork);
  const lines = ['### Sensitivity — equal-work scenarios only', ''];
  lines.push(
    `Excluded because their parsers do unequal work: \`${excluded.join('`, `')}\` (see "Known work asymmetries" in the scenarios section). ` +
      'The headline above still includes them; this table shows whether the ordering depends on them.'
  );
  lines.push('');
  lines.push(...overallTable(equalWork, scoreboard));
  lines.push('');
  lines.push(
    sameOrder
      ? '- Ordering holds: the same frameworks lead in the same order without those scenarios.'
      : '- Ordering **changes** without those scenarios: at least one position in the headline depends on a parser that does less work.'
  );
  lines.push('');
  return lines;
}

function headline(scoreboard) {
  const { likeForLike } = scoreboard.overall;
  const leaders = likeForLike.rows.filter((r) => r.rank === 1);
  const target = likeForLike.rows.find((r) => isTargetFramework(r.fwId));
  const lines = [];

  if (leaders.length === 1) {
    const [winner] = leaders;
    lines.push(
      `- **Overall (like-for-like): ${winner.name}** — ratio ${ratioText(winner)} ` +
        `(95% CI ${intervalText(winner)}), ${winner.wins} outright cell win(s)`
    );
  } else if (leaders.length > 1) {
    lines.push(
      `- **Overall (like-for-like): ${leaders.length}-way tie at rank 1** — ` +
        `${leaders.map((r) => r.name).join(', ')}. Their 95% intervals overlap, or there were too ` +
        'few runs per cell to separate them, so no single leader is claimed.'
    );
  }
  if (target && target.rank !== null && !leaders.some((r) => r.fwId === target.fwId)) {
    lines.push(
      `- **NextRush: rank ${target.rank}** — ratio ${ratioText(target)} ` +
        `(95% CI ${intervalText(target)}), average cell rank ${target.avgRank}`
    );
  }
  lines.push(
    `- **Scored on:** ${likeForLike.scenarioCount} like-for-like scenarios × ` +
      `${likeForLike.connectionCount} concurrency levels × ${scoreboard.frameworks.length} frameworks ` +
      `(${likeForLike.cellCount} ranked cells)`
  );
  if (likeForLike.baselineMissing) {
    lines.push(
      '- **No baseline for some frameworks:** a framework needs the raw baseline of its own runtime ' +
        'in the same run to get a ratio; those rows show `—` and are unranked.'
    );
  }
  const unscored = likeForLike.unscoredScenarioIds ?? [];
  if (unscored.length > 0) {
    lines.push(
      `- **Not scored:** \`${unscored.join('`, `')}\` — like-for-like, but ` +
        'measured only below the headline concurrency levels (see the per-scenario connection caps), ' +
        'so it contributes no ranked cells and is excluded from the score rather than counted ' +
        'as a cell nobody could be ranked in'
    );
  }
  return lines;
}

/**
 * States how balanced measurement position actually was, rather than letting
 * "rotated" imply it was balanced (audit F-22).
 */
function positionBalanceLines(scoreboard) {
  const positions = scoreboard.positions;
  if (!positions) return [];

  const detail = positions.rows
    .slice()
    .sort((a, b) => a.meanPosition - b.meanPosition)
    .map((row) => `${row.fwId} ${row.meanPosition}`)
    .join(' · ');

  const lines = ['### Measurement position balance', ''];
  if (positions.balanced) {
    lines.push(
      `Every framework occupied every measurement position an equal number of times ` +
        `(${scoreboard.configuration?.runs} runs across ${positions.frameworkCount} frameworks). ` +
        `Mean position: ${detail}.`
    );
  } else {
    lines.push(
      `> ⚠️ **Position is not fully balanced.** ${scoreboard.configuration?.runs} runs across ` +
        `${positions.frameworkCount} frameworks means each framework visits only ` +
        `${scoreboard.configuration?.runs} of ${positions.frameworkCount} positions, and mean position ` +
        `spreads ${positions.spread} slots: ${detail}. Rotation balances position exactly only when ` +
        'the run count is a multiple of the framework count.'
    );
  }
  lines.push('');
  return lines;
}

/**
 * Names the adjacent orderings this run could not resolve, so a noise-sized gap
 * is never read as a result (audit F-20).
 */
function resolutionLines(scoreboard) {
  const resolution = scoreboard.resolution;
  if (!resolution || resolution.count === 0) return [];

  const lines = ['### Orderings this run could not resolve', ''];
  lines.push(
    `${resolution.count} adjacent headline comparison(s) have a 95% bootstrap interval for the ` +
      'throughput ratio that includes 1.0, or too few runs to build one. Those orderings reflect ' +
      'measurement noise, not performance — they share a rank and must not be cited as a ranking.'
  );
  lines.push('');
  lines.push(
    ...table(
      ['Frameworks within noise of each other', 'Cells'],
      resolution.tiedFrameworkPairs.map((pair) => [`\`${pair.key}\``, pair.cells])
    )
  );
  lines.push('');
  return lines;
}

function aboveBaselineLines(scoreboard) {
  const cells = scoreboard.aboveBaseline ?? [];
  if (cells.length === 0) return [];
  const lines = ['### Frameworks above their own baseline', ''];
  lines.push(
    'A framework built on the raw runtime should not outrun the runtime it is built on. Each cell below has a ' +
      '95% interval entirely above the baseline, so either the baseline does extra work in that scenario or ' +
      'something other than the framework (noise, host load, ordering) moved the result. Check these before ' +
      'trusting any ranking.'
  );
  lines.push('');
  lines.push(
    ...table(
      ['Framework', 'Scenario', 'Connections', 'Ratio', '95% CI'],
      cells.map((c) => [
        c.name,
        c.scenarioName,
        `${c.connection}c`,
        ratioText(c),
        intervalText(c),
      ])
    )
  );
  lines.push('');
  return lines;
}

export function scoreboardSection(scoreboard) {
  const positionControl = scoreboard.configuration?.positionControl ?? scoreboard.configuration?.order;

  // fix-benchmark-position-bias / fix-benchmark-harness-integrity: a direct A/B
  // showed the framework measured FIRST in an invocation scores materially
  // lower than the same framework measured later, reversible by swapping which
  // one goes first. Anything other than a recorded rotation therefore cannot
  // back a ranking — a missing value is treated the same as an explicit
  // "fixed", using the same `positionControl ?? order` fallback the Load
  // Configuration table already uses, so the two sections of one report can
  // never disagree about whether the run backs a ranking. A single-framework
  // report is exempt — there is no cross-framework position to counterbalance.
  if (scoreboard.frameworks.length > 1 && positionControl !== 'rotated') {
    return [
      '## Scoreboard',
      '',
      '> ⚠️ **Not a ranking.** This run used a fixed measurement order (no rotation, no ' +
        'shuffle). A direct A/B on this harness showed the framework measured first in an ' +
        "invocation scores materially lower than the same framework measured later — reversible " +
        'by swapping which one goes first. Re-run with `--rotate` (on by default for publishable, ' +
        'multi-run, multi-framework comparisons) before drawing any cross-framework conclusion.',
      '',
    ];
  }

  const { likeForLike, all } = scoreboard.overall;
  const lines = ['## Scoreboard', ''];

  lines.push(
    `Every framework is measured in **each of the ${scoreboard.scenarios.length} scenarios at each ` +
      `of the ${scoreboard.connections.length} concurrency levels** ` +
      `(${scoreboard.connections.join('c, ')}c). The score is the geometric mean of each framework's ` +
      'throughput relative to the baseline of its own runtime (Raw Node.js or Raw Bun = 1.000), ' +
      'with a 95% percentile-bootstrap interval over the per-run results (2000 seeded resamples). ' +
      'Frameworks whose intervals overlap share a rank.'
  );
  lines.push('');
  lines.push(...headline(scoreboard));
  lines.push('');

  lines.push('### Overall ranking — like-for-like scenarios only');
  lines.push('');
  lines.push(...overallTable(likeForLike, scoreboard, { perConnection: true }));
  lines.push('');

  lines.push(...sensitivityLines(scoreboard));
  lines.push(...aboveBaselineLines(scoreboard));
  lines.push(...resolutionLines(scoreboard));
  lines.push(...positionBalanceLines(scoreboard));

  const chart = overallRatioChart(scoreboard);
  if (chart) {
    lines.push(chart, '');
  }

  lines.push(`### Overall ranking — all ${all.scenarioCount} scenarios`);
  lines.push('');
  lines.push(
    'Includes `middleware-stack` and `error-handling`, which are **not like-for-like** — each ' +
      "framework uses its own mechanism (middleware chain vs. hook vs. manual call). Shown for " +
      'completeness, not as the headline number.'
  );
  lines.push('');
  lines.push(...overallTable(all, scoreboard));
  lines.push('');

  const radar = scenarioProfileRadar(scoreboard);
  if (radar) {
    lines.push(`### Shape of the results @ ${scoreboard.primaryConnection} connections`);
    lines.push('');
    lines.push(
      "Each axis is one like-for-like scenario, normalized to that scenario's fastest result."
    );
    lines.push('');
    lines.push(radar, '');
  }

  return lines;
}
