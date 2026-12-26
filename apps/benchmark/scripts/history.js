#!/usr/bin/env node
import { existsSync } from 'node:fs';

import { parseArgs } from '../src/core/args.js';
import { DEFAULT_LEDGER_PATH, openLedger, queryRuns } from '../src/ledger/ledger.js';

const HISTORY_FLAGS = {
  values: ['rt', 'scenario', 'tier', 'last', 'db'],
  booleans: ['json', 'help'],
};

const args = parseArgs(process.argv.slice(2), HISTORY_FLAGS);
if (args.help) {
  console.log(`Usage: node scripts/history.js [--rt <node|bun|deno>] [--scenario <id>] [--tier <tier>] [--last <n>] [--db <path>] [--json]`);
  process.exit(0);
}

const dbPath = typeof args.db === 'string' ? args.db : DEFAULT_LEDGER_PATH;
if (!existsSync(dbPath)) {
  console.log(`No ledger found yet at ${dbPath}. Run xray.mjs to populate it.`);
  process.exit(0);
}

const db = openLedger(dbPath);
try {
  const rows = queryRuns(db, {
    rt: typeof args.rt === 'string' ? args.rt : null,
    scenario: typeof args.scenario === 'string' ? args.scenario : null,
    tier: typeof args.tier === 'string' ? args.tier : null,
    limit: args.last ? Number(args.last) : 15,
  });
  if (args.json) {
    console.log(JSON.stringify(rows, null, 2));
  } else if (rows.length === 0) {
    console.log('No matching runs recorded.');
  } else {
    console.log('id | commit | rt | target | scenario | tier | rps | p99ms | cyc/req | l1i/req | fe% | mux% | sib%');
    for (const r of rows) {
      console.log(
        [
          r.id,
          `${r.commit_sha ?? '?'}${r.git_dirty ? '*' : ''}`,
          r.runtime,
          r.target ?? '-',
          r.scenario,
          r.verdict_tier ?? '-',
          r.rps != null ? Math.round(r.rps) : '-',
          r.p99_ms ?? '-',
          r.cyc_per_req ?? '-',
          r.l1i_per_req ?? '-',
          r.tma_frontend_pct ?? '-',
          r.min_mux_pct ?? '-',
          r.client_sibling_noise_pct ?? '-',
        ].join(' | ')
      );
    }
  }
} finally {
  db.close();
}
