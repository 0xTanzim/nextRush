import { METRICS_INTERVAL_MS } from '../../catalog/constants.js';
import { KNOWN_LIMITATIONS } from '../../catalog/limitations.js';
import { int, rps, table } from './format.js';

const MEGABYTE_FACTOR = { B: 1 / 1048576, KB: 1 / 1024, MB: 1, GB: 1024 };

function parseMegabytes(text) {
  const match = /^([\d.]+)\s*(B|KB|MB|GB)$/.exec(String(text || '').trim());
  if (!match) return null;
  return parseFloat(match[1]) * MEGABYTE_FACTOR[match[2]];
}

export function headerSection(scoreboard) {
  const lines = [];
  lines.push('# NextRush Benchmark Report');
  lines.push('');
  lines.push(
    `**Run ID:** \`${scoreboard.runId}\` · **Date:** ${scoreboard.timestamp} · ` +
      `**Profile:** ${scoreboard.profile}${scoreboard.publishable ? '' : ' (NOT publishable)'} · ` +
      `**Tool:** ${scoreboard.tool}`
  );
  lines.push('');
  lines.push(
    `**Frameworks:** ${scoreboard.frameworks.map((f) => f.name).join(' · ')}` +
      (scoreboard.failed.length ? ` · **Failed:** ${scoreboard.failed.map((f) => f.name).join(', ')}` : '')
  );
  lines.push('');

  if (!scoreboard.publishable) {
    const reason = scoreboard.publishableReason;
    lines.push(
      reason
        ? `> ⚠️ This profile is NOT publishable: ${reason}`
        : '> ⚠️ This profile is NOT publishable. Single-run or stress profiles carry no meaningful ' +
            'variance. Use `--profile full` (5 runs) for numbers that leave this repo.'
    );
    lines.push('');
  }

  if (scoreboard.competitorTimeouts?.total > 0) {
    const list = (scoreboard.competitorTimeouts.frameworks ?? []).join(', ');
    lines.push(
      `> ℹ️ **Competitor saturation disclosure:** ${scoreboard.competitorTimeouts.total} socket timeout(s) occurred on non-target comparison server(s) (${list}). Target and baseline servers recorded 0 socket timeouts.`
    );
    lines.push('');
  }

  lines.push(
    '> Every table and chart below is derived from `results.json` in this directory. ' +
      'Regenerate any of it without re-measuring: `pnpm report:generate --id ' +
      `${scoreboard.runId}\`.`
  );
  lines.push('');

  return lines;
}

const isUnverified = (fw) => fw.sampleCoverage?.starved !== false;

const coverageLabel = (fw) => {
  const coverage = fw.sampleCoverage;
  if (!coverage) return 'not recorded — predates coverage tracking';
  return `${coverage.coveragePct}%${coverage.starved ? ' ⚠️ starved' : ''}`;
};

export function resourcesSection(scoreboard) {
  const sampled = scoreboard.frameworks.filter(
    (fw) => fw.memory?.samples > 0 || fw.cpu?.samples > 1 || fw.gc?.count > 0
  );
  const gcSaturation = Array.isArray(scoreboard.gcSaturation) ? scoreboard.gcSaturation : [];
  if (sampled.length === 0 && gcSaturation.length === 0) return [];

  const unverified = sampled.filter(isUnverified);

  const lines = ['## Resource Usage', ''];
  if (sampled.length > 0) {
    lines.push(
      `Sampled from \`/proc\` every ${METRICS_INTERVAL_MS / 1000}s for the server process only — the load ` +
        'generator runs in a separate process and is not counted.'
    );
    lines.push('');
  }
  if (unverified.length > 0) {
    lines.push(
      '> ⚠️ **CPU and RSS below are not verified measurements of the load** for ' +
        `${unverified.map((fw) => fw.name).join(', ')}. The sampler shares a process with the load ` +
        'generator, so unless it demonstrably covered its own window the figures may describe the ' +
        'idle pauses between timed runs rather than the runs themselves. Coverage per framework is ' +
        'in the table. Throughput and latency are unaffected — they come from the load generator, ' +
        'not this sampler.'
    );
    lines.push('');
  }
const fmtCpu = (val) => (typeof val === 'number' && Number.isFinite(val) ? `${val}%` : 'not measured');

  if (sampled.length > 0) {
    lines.push(
      ...table(
        ['Framework', 'RSS peak', 'RSS avg', 'CPU avg', 'CPU peak', 'Sample coverage', 'GC events', 'GC pause total'],
        sampled.map((fw) => [
          fw.name,
          fw.memory?.rssPeak || '—',
          fw.memory?.rssAvg || '—',
          fw.cpu?.samples > 1 && !isUnverified(fw) ? fmtCpu(fw.cpu.cpuAvgPct) : 'not verified',
          fw.cpu?.samples > 1 && !isUnverified(fw) ? fmtCpu(fw.cpu.cpuMaxPct) : 'not verified',
          coverageLabel(fw),
          fw.gc?.count ? int(fw.gc.count) : '—',
          fw.gc?.count ? `${fw.gc.totalPauseMs}ms` : '—',
        ])
      )
    );
    lines.push('');
  }

  for (const fw of sampled) {
    lines.push(`### ${fw.name}`, '');
    lines.push(
      ...table(
        ['Metric', 'Value'],
        [
          ['RSS peak', fw.memory?.rssPeak || '—'],
          ['RSS avg', fw.memory?.rssAvg || '—'],
          [
            'RSS min / max',
            fw.memory?.rssMin && fw.memory?.rssPeak ? `${fw.memory.rssMin} / ${fw.memory.rssPeak}` : '—',
          ],
          [
            'CPU avg / peak',
            fw.cpu?.samples > 1 && !isUnverified(fw)
              ? `${fmtCpu(fw.cpu.cpuAvgPct)} / ${fmtCpu(fw.cpu.cpuMaxPct)}`
              : 'not verified — sampler coverage unproven',
          ],
          ['Samples', fw.memory?.samples ?? fw.cpu?.samples ?? '—'],
          ['Sample coverage', coverageLabel(fw)],
          [
            'GC events',
            fw.gc?.count
              ? `${int(fw.gc.count)} (${fw.gc.scavenges ?? 0} scavenge / ${fw.gc.markCompacts ?? 0} mark-compact)`
              : 'not traced (enable with --trace-gc)',
          ],
          [
            'GC pause',
            fw.gc?.count
              ? `${fw.gc.totalPauseMs}ms total · ${fw.gc.maxPauseMs}ms max · ${fw.gc.avgPauseMs ?? '—'}ms avg`
              : '—',
          ],
        ]
      )
    );
    lines.push('');
  }

  const withPerf = scoreboard.frameworks.filter((fw) => fw.perf && (fw.perf.samples > 0 || (fw.perf.excludedMuxSamples ?? 0) > 0));
  if (withPerf.length > 0) {
    lines.push('### Hardware Counters (`perf stat`)', '');
    lines.push(
      ...table(
        ['Framework', 'Perf samples', 'Excluded (low mux)', 'IPC (avg)', 'Cycles / req (avg)', 'Instructions (total)', 'Cache misses (total)'],
        withPerf.map((fw) => [
          fw.name,
          int(fw.perf.samples),
          int(fw.perf.excludedMuxSamples ?? 0),
          typeof fw.perf.ipc === 'number' && Number.isFinite(fw.perf.ipc) ? fw.perf.ipc.toFixed(2) : '—',
          typeof fw.perf.cyclesPerReq === 'number' && Number.isFinite(fw.perf.cyclesPerReq) ? int(fw.perf.cyclesPerReq) : '—',
          typeof fw.perf.instructions === 'number' && Number.isFinite(fw.perf.instructions) ? int(fw.perf.instructions) : '—',
          typeof fw.perf.cacheMisses === 'number' && Number.isFinite(fw.perf.cacheMisses) ? int(fw.perf.cacheMisses) : '—',
        ])
      )
    );
    lines.push('');
  }

  if (gcSaturation.length > 0) {
    lines.push('### GC & Memory Behaviour at Saturation (`--gc-pass`)', '');
    lines.push(
      'Collected in an isolated post-benchmark pass (Node `--trace-gc` pause breakdown; Bun JSC RSS peak) so tracing never distorts headline throughput.',
      ''
    );
    lines.push(
      ...table(
        ['Framework', 'Runtime', 'Events', 'Scavenges', 'Mark-Compacts', 'Total Pause', 'Avg Pause', 'Max Pause', 'RSS Peak'],
        gcSaturation.map((row) => {
          const isNode = !row.runtime || row.runtime === 'node';
          const isMeasured = isNode && row.gcStatus !== 'unavailable' && row.gcStatus !== 'unsupported' && typeof row.count === 'number';
          return [
            row.framework || row.frameworkId,
            row.runtime || 'node',
            isMeasured ? int(row.count) : isNode ? 'unavailable' : '— (JSC)',
            isMeasured && typeof row.scavenges === 'number' ? int(row.scavenges) : '—',
            isMeasured && typeof row.markCompacts === 'number' ? int(row.markCompacts) : '—',
            isMeasured && row.totalPauseMs !== null && row.totalPauseMs !== undefined ? `${row.totalPauseMs}ms` : '—',
            isMeasured && row.avgPauseMs !== null && row.avgPauseMs !== undefined ? `${row.avgPauseMs}ms` : '—',
            isMeasured && row.maxPauseMs !== null && row.maxPauseMs !== undefined ? `${row.maxPauseMs}ms` : '—',
            row.rssPeak || '—',
          ];
        })
      ),
      ''
    );
  }

  return lines;
}

export function efficiencySection(scoreboard) {
  const scenarioId = scoreboard.scenarios[0]?.id;
  const conn = scoreboard.primaryConnection;

  const anySampled = scoreboard.frameworks.filter(
    (fw) => fw.memory?.samples > 0 || fw.cpu?.samples > 1
  );
  const measurable = anySampled.filter((fw) => !isUnverified(fw));

  if (anySampled.length === 0) return [];

  if (measurable.length === 0) {
    return [
      '## Efficiency — throughput per resource',
      '',
      '> Not reported for this run. The `/proc` sampler did not demonstrably cover its own window, so ' +
        'the CPU and RSS aggregates cannot be shown to describe the measured load and any ' +
        'throughput-per-resource ratio derived from them would be meaningless. See **Resource Usage** ' +
        'for the coverage figures.',
      '',
    ];
  }

  const rowFor = (fw, cell, mode) => {
    const rps = cell?.rps;
    const resources = mode === 'cell' ? cell?.resources : null;
    const cpuPct = mode === 'cell' ? resources?.cpuAvgPct ?? null : fw.cpu?.samples > 1 ? fw.cpu.cpuAvgPct : null;
    const rssMb =
      mode === 'cell' ? (resources?.rssPeakBytes ? resources.rssPeakBytes / 1048576 : null) : parseMegabytes(fw.memory?.rssPeak);
    return {
      name: fw.name,
      rps,
      cpuPct,
      rssPeak: rssMb ? `${rssMb.toFixed(1)} MB` : mode === 'cell' ? '—' : fw.memory?.rssPeak || '—',
      perCpu: rps && cpuPct ? Math.round(rps / cpuPct) : null,
      perMb: rps && rssMb ? Math.round(rps / rssMb) : null,
    };
  };

  const cellOf = (fw) => scoreboard.cells[fw.id]?.[scenarioId]?.[conn];
  const withRps = scoreboard.frameworks.filter((fw) => cellOf(fw)?.rps);
  const cellMode = withRps.length > 0 && withRps.every((fw) => cellOf(fw)?.resources);
  const rows = (cellMode ? withRps : measurable).map((fw) => rowFor(fw, cellOf(fw), cellMode ? 'cell' : 'run')).filter((row) => row.rps);
  if (rows.length === 0) return [];

  const scenarioName = scoreboard.scenarios[0]?.name || scenarioId;
  const lines = [
    cellMode
      ? `## Efficiency — ${scenarioName} throughput vs. its own CPU/RSS`
      : `## Efficiency — ${scenarioName} throughput vs. whole-run CPU/RSS`,
    '',
  ];
  lines.push(
    ...table(
      ['Framework', 'RPS', 'CPU avg', 'RPS per CPU%', 'RSS peak', 'RPS per MB'],
      rows.map((row) => [
        row.name,
        int(row.rps),
        row.cpuPct !== null ? `${row.cpuPct}%` : 'not measured',
        row.perCpu ?? '—',
        row.rssPeak,
        row.perMb ?? '—',
      ])
    )
  );
  lines.push('');
  lines.push(
    cellMode
      ? `RPS and resources are ${scenarioName} at ${conn} connections, with CPU and RSS measured during this ` +
          "scenario's own runs (median across runs whose sampler covered its window). CPU can exceed 100% " +
          '— it is summed across cores. RSS peak includes heap V8 has not yet reclaimed.'
      : `RPS is ${scenarioName}'s figure at ${conn} connections; CPU and RSS are a **whole-run aggregate** ` +
          'from the `/proc` sampler, covering only the share of the run reported as *Sample coverage* in ' +
          '**Resource Usage** — not scoped to this one scenario, and not necessarily continuous. CPU can ' +
          'exceed 100% — it is summed across cores. RSS peak includes heap V8 has not yet reclaimed. ' +
          'Treat both ratio columns as an order-of-magnitude comparison across mismatched measurement ' +
          'windows, not a precise per-scenario cost model.'
  );
  lines.push('');

  return lines;
}

export function rawResultsSection(scoreboard, { singleRun }) {
  const lines = [];
  lines.push('## Raw results per framework');
  lines.push('');

  for (const fw of scoreboard.frameworks) {
    lines.push('<details>');
    lines.push(`<summary>${fw.name} — all scenarios and concurrency levels</summary>`);
    lines.push('');
    lines.push(
      ...table(
        ['Scenario', 'Conn', 'RPS', 'CV%', 'p50', 'p95', 'p99', 'p99.9', 'Valid runs', 'Non-2xx'],
        scoreboard.scenarios.flatMap((scenario) =>
          scoreboard.connections
            .map((conn) => {
              const cell = scoreboard.cells[fw.id][scenario.id][conn];
              if (!cell) return null;
              return [
                scenario.name,
                conn,
                `${rps(cell, singleRun)}${cell.invalid ? ' ⚠️' : ''}`,
                `${cell.cv}%`,
                cell.p50 || 'N/A',
                cell.p95 || 'N/A',
                cell.p99 || 'N/A',
                cell.p999 || 'N/A',
                cell.validRuns,
                int(cell.nonOk),
              ];
            })
            .filter(Boolean)
        )
      )
    );
    lines.push('');
    lines.push('</details>');
    lines.push('');
  }

  for (const failure of scoreboard.failed) {
    lines.push(`### ${failure.name} — ERROR`);
    lines.push('');
    lines.push(`\`\`\`\n${failure.error}\n\`\`\``);
    lines.push('');
  }

  return lines;
}

function parityClaimLine(scoreboard) {
  const parity = scoreboard.configuration?.parity;
  if (!parity) {
    return (
      '- **Parity:** not recorded for this run (predates parity-outcome tracking) — re-run ' +
      '`pnpm bench:validate` to confirm fairness independently'
    );
  }
  if (parity.failures?.length > 0) {
    return (
      `- **Parity:** validation FAILED for this run (${parity.failures.length} mismatch(es)) — ` +
      'do not treat this run as a fair comparison'
    );
  }
  if (!parity.validated) {
    return `- **Parity:** not validated for this run — ${parity.skippedReason || 'reason not recorded'}`;
  }
  return (
    '- **Parity:** validated — response bodies AND `Content-Type` confirmed byte-identical across ' +
    'servers before timing (`scripts/validate-parity.js`)'
  );
}

const TOOL_NATURE = {
  wrk: 'C, separate process',
  oha: 'Rust, separate process',
  wrk2: 'C / HdrHistogram, open-loop',
  autocannon: 'Legacy Node.js fallback (retired)',
};

function loadModelLine(model) {
  if (!model) return '- **Load model:** not recorded for this run, so latency cannot be read as corrected or uncorrected.';
  if (model.kind === 'open-loop') {
    return (
      `- **Load model:** open-loop at ${model.offeredRate} requests/s offered, latency corrected for coordinated ` +
      "omission. Throughput here is the offered rate, not the server's capacity."
    );
  }
  return (
    '- **Load model:** closed-loop. Each connection waits for a response before sending the next request, so ' +
    "when a server saturates the client slows with it and p99 hides queueing delay (coordinated omission). " +
    "Percentiles are the median of each run's percentile, not a merged histogram."
  );
}

export function methodologySection(scoreboard, { singleRun }) {
  const lines = [];
  lines.push('---');
  lines.push('');
  lines.push('## Fairness and methodology');
  lines.push('');
  lines.push(
    `- **Tool:** ${scoreboard.tool} ` +
      `(${TOOL_NATURE[scoreboard.tool] ?? 'separate load-generator process'})`
  );
  lines.push(loadModelLine(scoreboard.configuration.loadModel));
  lines.push('- **Pipelining:** disabled (pipelining=1)');
  lines.push(
    `- **Statistical rigor:** ${scoreboard.configuration.runs} run(s); ` +
      `${singleRun ? '**single run — no variance; not publishable**' : 'mean ± stddev and CV reported per data point'}`
  );
  lines.push('- **Warmup:** framework-level (root) plus per-scenario path warmup before measurement');
  lines.push(
    '- **Invalid-run handling:** any non-2xx in a success scenario excludes that run from the ' +
      'mean/stddev (not merely flagged)'
  );
  lines.push("- **Latency:** the median of each run's percentile, not a merged histogram");
  lines.push(parityClaimLine(scoreboard));
  lines.push(
    `- **Ranking point:** ${scoreboard.primaryConnection} connections — the highest level in this ` +
      'run. The lowest level (often 1 connection) measures per-request latency, not throughput, ' +
      'so it is reported but not used as the headline.'
  );
  {
    const likeCount = scoreboard.likeForLikeScenarioIds.length;
    const excluded = scoreboard.scenarios.filter((s) => !s.identicalOutput).map((s) => s.name);
    const summary =
      excluded.length > 0
        ? `${likeCount} scenario${likeCount === 1 ? '' : 's'} do${likeCount === 1 ? 'es' : ''} byte-identical work. ` +
          `\`${excluded.join('`, `')}\` use${excluded.length === 1 ? 's' : ''} each framework's own idiomatic ` +
          `mechanism and ${excluded.length === 1 ? 'is' : 'are'} **excluded from the headline score** — reported ` +
          'separately and tagged ⚠️ idiomatic.'
        : likeCount === 1
          ? 'The one scenario in this run does byte-identical work.'
          : `All ${likeCount} scenarios in this run do byte-identical work.`;
    lines.push(`- **Scenario fairness:** ${summary}`);
  }
  lines.push(
    '- **What "identical" means:** the parity gate proves the RESPONSE is identical (status, body ' +
      'bytes, content type, framing, full header set). It does not prove equivalent work — see ' +
      '*Known work asymmetries* under Scenarios Executed.'
  );
  lines.push('- **Known limitations:**');
  for (const limitation of KNOWN_LIMITATIONS) lines.push(`  - ${limitation.text}`);
  lines.push(
    '- **Handler shape:** micro-scenarios (`hello-world`, `json-serialize`, `route-params`) isolate pure ' +
      'routing/serialization without accumulating middleware state, while `realistic-api` exercises 2 middleware ' +
      'layers, auth/request headers, route + query params, and structured JSON output together.'
  );
  lines.push('');

  lines.push('## Reproduce this');
  lines.push('');
  lines.push('```bash');
  lines.push('cd apps/benchmark');
  lines.push('pnpm bench:validate                         # prove the servers do identical work');
  lines.push(`pnpm bench:compare --profile ${scoreboard.profile}   # re-measure (hours)`);
  lines.push(`pnpm report:generate --id ${scoreboard.runId}   # re-derive every artifact (seconds)`);
  lines.push('```');
  lines.push('');
  lines.push(
    'Performance varies by hardware. The only numbers that matter for your capacity planning ' +
      'are the ones you measure on your own machine.'
  );
  lines.push('');

  return lines;
}
