#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { probeCliInspect, REPO_ROOT, withFunctionalFixture } from './probes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BARE_CONTEXT = ['AGENTS.md', 'skills/nextrush/SKILL.md'];
const MANIFEST_CONTEXT = ['packages/nextrush/llms.txt', 'packages/nextrush/agent-manifest.json'];
const CRITERIA_IDS = [
  'C1_APP_REQUEST_CONVENIENCE',
  'C2_OFFLINE_PACKAGE_MANIFEST',
  'C3_UNIVERSAL_ERROR_V1_ON_404_AND_PLAIN_ERROR',
  'C4_ROUTER_NATIVE_AX_SUBPATH',
  'C5_CORE_AX_MODEL_AND_EXPLAIN',
  'C6_DEV_CLI_INSPECTS_FUNCTIONAL_APP',
  'C7_BRANDED_DI_ERROR_ENVELOPE',
  'C8_DI_NATIVE_AX_SUBPATH',
  'C9_UNIFIED_DOCTOR_CHECK_SCHEMA',
];

const readRepo = (rel) => readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const existsRepo = (rel) => existsSync(path.join(REPO_ROOT, rel));
const estimateTokens = (text) => Math.ceil(text.length / 4);
const tokensFor = (rels) => rels.reduce((sum, rel) => sum + estimateTokens(readRepo(rel)), 0);

const MANIFEST_EVIDENCE = {
  C1_APP_REQUEST_CONVENIENCE: {
    files: ['packages/nextrush/llms.txt', 'packages/nextrush/agent-manifest.json'],
    needle: 'app.request',
  },
  C3_UNIVERSAL_ERROR_V1_ON_404_AND_PLAIN_ERROR: {
    files: ['packages/nextrush/llms.txt', 'packages/errors/agent-manifest.json'],
    needle: 'nextrush.error.v1',
  },
  C4_ROUTER_NATIVE_AX_SUBPATH: { files: ['packages/router/agent-manifest.json'], needle: '"./ax"' },
  C5_CORE_AX_MODEL_AND_EXPLAIN: {
    files: ['packages/core/agent-manifest.json', 'packages/nextrush/agent-manifest.json'],
    needle: '"./ax"',
  },
  C6_DEV_CLI_INSPECTS_FUNCTIONAL_APP: { files: ['packages/dev/agent-manifest.json'], needle: 'inspect' },
  C7_BRANDED_DI_ERROR_ENVELOPE: { files: ['packages/di/agent-manifest.json'], needle: 'nextrush.error.v1' },
  C8_DI_NATIVE_AX_SUBPATH: { files: ['packages/di/agent-manifest.json'], needle: '"./ax"' },
  C9_UNIFIED_DOCTOR_CHECK_SCHEMA: { files: ['packages/class/agent-manifest.json'], needle: 'retryable' },
};

const AX_SUBPATH_PACKAGES = {
  C4_ROUTER_NATIVE_AX_SUBPATH: ['packages/router'],
  C5_CORE_AX_MODEL_AND_EXPLAIN: ['packages/core', 'packages/nextrush'],
  C8_DI_NATIVE_AX_SUBPATH: ['packages/di'],
};

function runBareHarness() {
  const result = spawnSync(process.execPath, [path.join(HERE, 'v0-baseline.mjs')], { encoding: 'utf8' });
  const report = JSON.parse(result.stdout);
  const byId = new Map(report.scenarios.flatMap((s) => s.criteria).map((c) => [c.id, c.pass]));
  return CRITERIA_IDS.map((id) => ({ id, answerable: byId.has(id), pass: byId.get(id) ?? null }));
}

function manifestCriteria() {
  return CRITERIA_IDS.map((id) => {
    if (id === 'C2_OFFLINE_PACKAGE_MANIFEST') {
      const pass = MANIFEST_CONTEXT.every(existsRepo);
      return { id, answerable: true, pass };
    }
    const evidence = MANIFEST_EVIDENCE[id];
    const pass = evidence.files.every((rel) => existsRepo(rel) && readRepo(rel).includes(evidence.needle));
    return { id, answerable: true, pass };
  });
}

async function importAxSubpath(pkgRel) {
  const pkg = JSON.parse(readRepo(`${pkgRel}/package.json`));
  const entry = pkg.exports?.['./ax'];
  const target = typeof entry === 'string' ? entry : (entry?.import ?? entry?.default);
  if (typeof target !== 'string') return undefined;
  const file = path.join(REPO_ROOT, pkgRel, target);
  if (!existsSync(file)) return undefined;
  return import(pathToFileURL(file).href);
}

async function axCriteria() {
  const loaded = new Map();
  for (const pkgs of Object.values(AX_SUBPATH_PACKAGES)) {
    for (const pkgRel of pkgs) {
      if (!loaded.has(pkgRel)) {
        loaded.set(pkgRel, await importAxSubpath(pkgRel).catch(() => undefined));
      }
    }
  }
  const importable = (pkgRel) => {
    const mod = loaded.get(pkgRel);
    return mod !== undefined && Object.keys(mod).length > 0;
  };
  return CRITERIA_IDS.map((id) => {
    const pkgs = AX_SUBPATH_PACKAGES[id];
    if (pkgs === undefined) return { id, answerable: false, pass: null };
    return { id, answerable: true, pass: pkgs.every(importable) };
  });
}

function cliCriteria(probe) {
  return CRITERIA_IDS.map((id) => {
    if (id !== 'C6_DEV_CLI_INSPECTS_FUNCTIONAL_APP') return { id, answerable: false, pass: null };
    return { id, answerable: true, pass: probe.pass };
  });
}

function summarize(profile, criteria, contextTokens) {
  const answerable = criteria.filter((c) => c.answerable);
  return {
    profile: profile.id,
    surface: profile.surface,
    contextTokens,
    answerable: answerable.length,
    passing: answerable.filter((c) => c.pass === true).length,
    criteria: criteria.map(({ id, answerable: ok, pass }) => ({ id, answerable: ok, pass })),
  };
}

async function main() {
  const writeSnapshot = process.argv.includes('--write-baseline');
  const bareTokens = tokensFor(BARE_CONTEXT);

  const cliProbe = withFunctionalFixture(probeCliInspect);
  const axExports = await importAxSubpath('packages/core');
  const capabilityTokens = estimateTokens(JSON.stringify(axExports?.CAPABILITIES ?? null));

  const profiles = [
    summarize(
      { id: 'bare', surface: 'AGENTS.md + nextrush skill; runtime behavior only' },
      runBareHarness(),
      bareTokens,
    ),
    summarize(
      { id: 'package-manifests', surface: 'bare + packages/nextrush llms.txt and agent-manifest.json' },
      manifestCriteria(),
      bareTokens + tokensFor(MANIFEST_CONTEXT),
    ),
    summarize(
      { id: 'nextrush/ax', surface: 'bare + importable ./ax subpaths (CAPABILITIES payload counted)' },
      await axCriteria(),
      bareTokens + capabilityTokens,
    ),
    summarize(
      { id: 'CLI', surface: 'bare + public nextrush inspect output on a functional app' },
      cliCriteria(cliProbe),
      bareTokens + estimateTokens(cliProbe.stdout),
    ),
  ];

  const report = {
    schema: 'nextrush.ax-eval.checkpoint.v1',
    milestone: 'M1 (Wave 6 checkpoint, Task 7.2)',
    capturedAt: new Date().toISOString(),
    nodeVersion: process.version,
    tokenEstimator: 'ceil(chars / 4)',
    method:
      'Deterministic surface-reachability proxy. The bare column checks that the capability holds at runtime; each other profile answers a criterion only from evidence its surface exposes (null = not answerable from that surface). No LLM agent runs are performed; agent lift is Task 11.1.',
    profiles,
  };

  if (writeSnapshot) {
    const outDir = path.join(HERE, 'baselines');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, 'checkpoint-m1.json'), `${JSON.stringify(report, null, 2)}\n`);
  }

  console.log(JSON.stringify(report, null, 2));
}

await main();
