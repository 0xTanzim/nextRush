#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtContext, createHarness, printSummary, readJsonIfPresent } from './lib/harness.mjs';
import { UsageError } from '../../src/core/cli-error.js';
import { EXIT } from '../../src/core/exit-codes.js';
import { assertBuiltOutputs } from '../../src/exec/built-outputs.js';
import { parseCheckArgv } from './lib/check-argv.mjs';
import { stageBundle, stageCold, stageInproc, stageWire } from './lib/stages/measure.mjs';
import { stageEdge } from './lib/stages/edge.mjs';
import { stageProbe } from './lib/stages/probe.mjs';
import { stageBookkeeping, stageHygiene } from './lib/stages/static-checks.mjs';
import { stageProfile } from './lib/stages/profile.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);

let parsed;
try {
  parsed = parseCheckArgv(argv);
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(`\u2716 ERROR: ${error.message}`);
  process.exit(EXIT.USAGE);
}
const { stages, rt, built } = parsed;

const want = (s) =>
  stages.length === 0 || stages.includes('all')
    ? !['profile', 'edge'].includes(s)
    : stages.includes(s);

const ctx = createHarness({
  here: HERE,
  repoRoot: resolve(HERE, '../../../..'),
  rt,
  budgets: JSON.parse(readFileSync(join(HERE, 'budgets.json'), 'utf8')),
  prev: readJsonIfPresent(join(HERE, '.out', `last-run.${rt}.json`)),
  argv,
  selectedStages: ['bundle', 'cold', 'inproc'].filter(want),
  built,
});

if (built) {
  try {
    const { packages, stale } = assertBuiltOutputs(resolve(HERE, '../../../..'));
    if (stale.length > 0) {
      ctx.row(
        'WARN',
        'built.stale',
        `${String(stale.length)} package(s) older than their source`,
        stale.map((pkg) => pkg.name).join(', ')
      );
    } else {
      ctx.row('PASS', 'built.preflight', `${String(packages.length)} package output(s) fresh`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

const startedAt = Date.now();
if (stages.includes('profile')) stageProfile(ctx);
if (want('hygiene')) stageHygiene(ctx);
if (want('bookkeeping')) stageBookkeeping(ctx);
if (want('bundle')) stageBundle(ctx);
if (want('cold')) stageCold(ctx);
if (want('inproc')) stageInproc(ctx);
if (want('wire')) await stageWire(ctx);
if (want('edge')) await stageEdge(ctx);

if (built) {
  const bctx = builtContext(ctx);
  if (want('bundle')) stageBundle(bctx);
  if (want('cold')) stageCold(bctx);
  if (want('inproc')) stageInproc(bctx);
  if (want('wire')) await stageWire(bctx);
}

if (want('probe')) await stageProbe(ctx);

ctx.finalize();
printSummary(ctx, startedAt);
ctx.save();
process.exit(ctx.failures.length > 0 ? 1 : 0);
