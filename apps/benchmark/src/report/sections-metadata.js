import { FRAMEWORKS } from '../../catalog/frameworks.js';
import { deviationsFor } from '../../catalog/deviations.js';
import { IDIOMATIC_SCENARIOS, STATIC_ACCESS, WORK_MANIFEST } from '../../catalog/work-manifest.js';
import { getScenario } from '../../catalog/scenarios.js';
import { fairnessTag, table } from './format.js';

const NOT_RECORDED = 'not recorded in this run';
const BACKLOG_NOT_VERIFIED = 'not verified for this run';

const DIRECTION_LABEL = Object.freeze({
  favours: '↑ favours this server',
  costs: '↓ costs this server',
  neutral: '· no measured effect',
});

const seconds = (ms) => (typeof ms === 'number' ? `${ms / 1000}s` : NOT_RECORDED);
const orNotRecorded = (value) => (value === null || value === undefined || value === '' ? NOT_RECORDED : value);

function backlogRow(parity) {
  if (parity?.validated && parity.mixedRuntimes && parity.backlogs) {
    const detail = Object.entries(parity.backlogs)
      .map(([id, b]) => `${id}=${b ?? '?'}`)
      .join(', ');
    return [
      'Accept-queue backlog',
      `mixed-runtime (${detail}; validated within each runtime)`,
    ];
  }
  if (parity?.validated && typeof parity.backlog === 'number') {
    return [
      'Accept-queue backlog',
      `${parity.backlog} (overrides each framework's own native default — see LISTEN_BACKLOG)`,
    ];
  }
  return ['Accept-queue backlog', BACKLOG_NOT_VERIFIED];
}

function toolLabel(scoreboard) {
  const version = scoreboard.system.toolVersion;
  if (!version) return scoreboard.tool;
  return String(version).startsWith(scoreboard.tool) ? String(version) : `${scoreboard.tool} ${version}`;
}

export function systemSection(scoreboard) {
  const entries = Object.entries(scoreboard.system);
  if (entries.length === 0) return [];

  const labels = {
    platform: 'Platform',
    arch: 'Architecture',
    nodeVersion: 'Node.js',
    bunVersion: 'Bun',
    cpuModel: 'CPU',
    cpuCores: 'CPU cores (logical)',
    totalMemory: 'Total memory',
    freeMemory: 'Free memory at start',
    kernelVersion: 'Kernel',
    uptime: 'Host uptime at start',
    timestamp: 'Measured at',
    toolVersion: 'Load tool version',
    cpuPinning: 'CPU pinning',
  };

  const lines = ['## System Information', ''];
  lines.push('The device these numbers describe. Different hardware produces different numbers.');
  lines.push('');
  lines.push(
    ...table(
      ['Property', 'Value'],
      entries.map(([key, value]) => [labels[key] || key, String(value)])
    )
  );
  lines.push('');
  return lines;
}

function buildLine(freshness) {
  if (!freshness || freshness.checked !== true) {
    return '**Build:** not verified — `dist/` was not compared with source, so the numbers may describe older code than the commit above.';
  }
  const fingerprint = freshness.fingerprint ? ` · fingerprint \`${freshness.fingerprint}\`` : '';
  if (freshness.staleCount > 0) {
    return (
      `**Build:** ⚠ ${freshness.staleCount} package(s) older than their source: ${freshness.stale.join(', ')}` +
      `${fingerprint} — numbers may describe older code than the commit above.`
    );
  }
  return `**Build:** ${freshness.packageCount} package(s) built after their last source change${fingerprint}`;
}

export function loadConfigurationSection(scoreboard) {
  const config = scoreboard.configuration;
  const runs = config.runs ?? 1;
  const measurements =
    scoreboard.frameworks.length * scoreboard.scenarios.length * scoreboard.connections.length * runs;

  const lines = ['## Load Configuration', ''];
  lines.push(
    `${scoreboard.frameworks.length} framework(s) × ${scoreboard.scenarios.length} scenario(s) × ` +
      `${scoreboard.connections.length} concurrency level(s) × ${runs} run(s) = ` +
      `**${measurements} timed runs** of ${config.duration || '?'} each.`
  );
  lines.push('');

  const git = scoreboard.git || { commit: null, dirty: null };
  lines.push(
    `**Commit:** ${git.commit ? '`' + git.commit + '`' : NOT_RECORDED}` +
      (git.dirty === true ? ' — **dirty working tree at measurement time**' : git.dirty === false ? ' (clean)' : '')
  );
  lines.push('');
  lines.push(buildLine(config.buildFreshness));
  lines.push('');

  const effective = config.nextrushEffectiveOptions;
  const effectiveRows = effective
    ? [
        ['NextRush effective timeout', `${effective.timeout} ms`],
        ['NextRush effective keepAliveTimeout', `${effective.keepAliveTimeout} ms`],
      ]
    : [];

  lines.push(
    ...table(
      ['Parameter', 'Value'],
      [
        ['Profile', `${scoreboard.profile}${scoreboard.publishable ? ' (publishable)' : ' (NOT publishable)'}`],
        ['Topology', config.topology || 'single-machine'],
        ['Load tool', toolLabel(scoreboard)],
        ['Duration', orNotRecorded(config.duration)],
        ['Connections', (config.connections || []).join(', ') || NOT_RECORDED],
        ['Runs per configuration', orNotRecorded(config.runs)],
        [
          'Threads (wrk)',
          config.threadsRequested !== undefined && config.threadsRequested !== config.threads
            ? `${config.threads} (reduced from ${config.threadsRequested} to match ${config.clientPinnedCpus} pinned client CPU(s))`
            : orNotRecorded(config.threads),
        ],
        [
          'Host load average at start',
          config.hostLoadAvgAtStart === undefined || config.hostLoadAvgAtStart === null
            ? NOT_RECORDED
            : String(config.hostLoadAvgAtStart),
        ],
        ['Pipelining', '1 (disabled — one in-flight request per connection)'],
        ['Framework warmup', orNotRecorded(config.warmupDuration)],
        ['Per-scenario warmup', orNotRecorded(config.scenarioWarmupDuration)],
        ['Cooldown between frameworks', config.cooldownMs === undefined ? NOT_RECORDED : seconds(config.cooldownMs)],
        ['Pause between tests', config.pauseBetweenTestsMs === undefined ? NOT_RECORDED : seconds(config.pauseBetweenTestsMs)],
        [
          'CPU pinning',
          config.pinCores
            ? `server cores ${config.pinCores}`
            : (scoreboard.frameworks.find((f) => f.serverPinCores)?.serverPinCores
              ? `server cores ${scoreboard.frameworks.find((f) => f.serverPinCores).serverPinCores}`
              : scoreboard.system.cpuPinning || 'off'),
        ],
        ['Client pinning', config.clientPinCores ? `client cores ${config.clientPinCores}` : 'off'],
        ...(config.clientPinCores
          ? [['Client-saturated runs excluded', String(scoreboard.saturatedExcludedRuns ?? 0)]]
          : []),
        ['Framework order', orNotRecorded(config.positionControl ?? config.order)],
        ['GC tracing', config.traceGc === undefined ? NOT_RECORDED : config.traceGc ? 'on' : 'off'],
        backlogRow(config.parity),
        ...effectiveRows,
      ]
    )
  );
  lines.push('');
  return lines;
}

export function frameworksSection(scoreboard, { frameworkVersions = null, versionSource = null } = {}) {
  const lines = ['## Frameworks Under Test', ''];
  const rows = [...scoreboard.frameworks, ...scoreboard.failed].map((fw) => {
    const config = FRAMEWORKS[fw.id] || {};
    const role = config.isBaseline ? 'baseline' : config.isTarget ? 'target' : 'comparison';
    const failed = scoreboard.failed.some((f) => f.id === fw.id);
    return [
      fw.id,
      frameworkVersions?.[fw.id] || 'not recorded',
      role,
      config.description || fw.name,
      failed ? '❌ failed to start' : '✓ measured',
    ];
  });

  lines.push(...table(['Server', 'Version', 'Role', 'Configuration', 'Status'], rows));
  lines.push('');
  lines.push(
    versionSource
      ? `Versions ${versionSource}.`
      : 'This run did not persist framework versions. Runs from now on record them; for older ' +
          'runs, check out the commit the run was made from to read `apps/benchmark/package.json`.'
  );
  lines.push('');
  return lines;
}

export function deviationsSection(scoreboard) {
  const measured = [...scoreboard.frameworks, ...scoreboard.failed];
  const rows = measured.flatMap((fw) =>
    deviationsFor(fw.id).map((deviation) => [
      fw.id,
      deviation.setting,
      deviation.from,
      deviation.to,
      DIRECTION_LABEL[deviation.direction] ?? deviation.direction,
      deviation.why,
    ])
  );
  if (rows.length === 0) return [];

  const lines = ['## Configuration deviations from framework defaults', ''];
  lines.push(
    'No server here runs entirely stock. Every deviation below exists to make the comparison ' +
      'measure the same work, and each is listed with who it plausibly helps — including where it ' +
      'costs the framework it applies to. A deviation not declared in `catalog/deviations.js` fails ' +
      'the disclosure test, so this table cannot silently fall behind the servers.'
  );
  lines.push('');
  lines.push(
    ...table(['Server', 'Setting', 'Framework default', 'This suite', 'Direction', 'Why'], rows)
  );
  lines.push('');
  return lines;
}

export function workManifestSection(scoreboard) {
  const measured = [...scoreboard.frameworks, ...scoreboard.failed].filter((fw) => WORK_MANIFEST[fw.id]);
  if (measured.length === 0) return [];

  const rows = measured.map((fw) => {
    const manifest = WORK_MANIFEST[fw.id];
    return [
      fw.id,
      ...IDIOMATIC_SCENARIOS.map((scenario) => manifest[scenario]),
      manifest.staticAccess === STATIC_ACCESS.PRELOADED ? 'preloaded at startup' : 'read per request',
    ];
  });

  return [
    '## Work performed in idiomatic scenarios',
    '',
    'The `middleware-stack`, `error-handling` and `static-file` scenarios use each framework\'s own ' +
      'mechanism, so they are not like-for-like and are excluded from the headline score. Every ' +
      'server runs the same number of middleware layers; the mechanism and the static-file access ' +
      'strategy are declared in `catalog/work-manifest.js` and checked against the server source.',
    '',
    ...table(['Server', 'Middleware stack', 'Error handling', 'Static file', 'Static file access'], rows),
    '',
  ];
}

export function scenariosSection(scoreboard) {
  const lines = ['## Scenarios Executed', ''];

  const rows = scoreboard.scenarios.map((scenario) => {
    const config = getScenario(scenario.id) || {};
    return [
      scenario.name,
      `\`${scenario.id}\``,
      config.method || '—',
      config.path ? `\`${config.path}\`` : '—',
      config.expectStatus ?? '—',
      `\`${scenario.category}\``,
      fairnessTag(scenario.identicalOutput),
    ];
  });

  lines.push(
    ...table(['Scenario', 'ID', 'Method', 'Path', 'Expected status', 'Category', 'Fairness'], rows)
  );
  lines.push('');
  lines.push(
    'All servers implement every endpoint from the same canonical payloads ' +
      '(`catalog/servers/_shared/payloads.js`). `⚠️ idiomatic` marks a scenario where the mechanism ' +
      'differs per framework by design, so it is excluded from the headline score.'
  );
  lines.push('');
  lines.push(
    '`like-for-like` means the **response** is verified identical — status, body bytes, content type, ' +
      'framing and the full header set are byte-compared across servers before any timing. It does ' +
      'not mean the work performed to produce that response is equivalent; where a known asymmetry ' +
      'exists it is named below.'
  );
  lines.push('');

  const withNotes = scoreboard.scenarios.filter((scenario) => scenario.workNotes);
  if (withNotes.length > 0) {
    lines.push('**Known work asymmetries**', '');
    for (const scenario of withNotes) {
      lines.push(`- \`${scenario.id}\` — ${scenario.workNotes}`);
    }
    lines.push('');
  }
  return lines;
}

export function singleFrameworkNotice(scoreboard) {
  const [only] = scoreboard.frameworks;
  return [
    '## Ranking',
    '',
    `Only one framework was benchmarked in this run (${only?.name || 'unknown'}), so there is ` +
      'nothing to rank. Its own measurements are below; run `pnpm bench:compare` for a ranked ' +
      'comparison.',
    '',
  ];
}
