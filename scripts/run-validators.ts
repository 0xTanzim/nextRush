/// <reference types="node" />

import { spawn } from 'node:child_process';

interface ValidatorTask {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
}

const EXCLUSIVE_VALIDATORS: readonly ValidatorTask[] = [
  // Writes and removes a temporary probe file under packages/runtime/src/.
  { name: 'validate:lint-rules', command: 'node', args: ['--test', 'tools/eslint-rules/*.test.mjs'] },
];

const PARALLEL_VALIDATORS: readonly ValidatorTask[] = [
  { name: 'validate:bins', command: 'bun', args: ['scripts/validate-bins.ts'] },
  { name: 'validate:esm-only', command: 'bun', args: ['scripts/validate-esm-only.ts'] },
  { name: 'validate:manifest-composition', command: 'bun', args: ['scripts/validate-manifest-composition.ts'] },
  { name: 'validate:package-registry', command: 'bun', args: ['apps/website/scripts/verify-registry-parity.ts'] },
  { name: 'validate:build-plugins', command: 'node', args: ['--test', 'tools/tsdown/*.test.mjs'] },
  { name: 'validate:doc-links', command: 'bun', args: ['scripts/verify-doc-links.ts'] },
  { name: 'validate:bundle-size', command: 'bun', args: ['scripts/validate-bundle-size.ts'] },
  { name: 'validate:hot-path-fences', command: 'bun', args: ['scripts/validate-hot-path-fences.ts'] },
  { name: 'validate:v5-invariants', command: 'bun', args: ['scripts/validate-v5-invariants.ts'] },
  { name: 'validate:architecture-boundaries', command: 'bun', args: ['scripts/validate-architecture-boundaries.ts'] },
  { name: 'validate:ax-errors', command: 'bun', args: ['scripts/validate-ax-errors.ts'] },
  { name: 'validate:security-hygiene', command: 'bun', args: ['scripts/validate-security-hygiene.ts'] },
  { name: 'validate:foundation-legacy-purge', command: 'node', args: ['scripts/validate-foundation-legacy-purge.mjs'] },
  { name: 'validate:dupes', command: 'pnpm', args: ['exec', 'jscpd', '--threshold', '1'] },
  {
    name: 'validate:unused',
    command: 'pnpm',
    args: ['exec', 'knip', '--no-progress', '--include', 'files,unlisted,unresolved', '--workspace', './packages/**'],
  },
  { name: 'docs:sync:check', command: 'bun', args: ['scripts/sync-docs.ts', '--check'] },
  { name: 'validate:clean-checkout', command: 'bun', args: ['scripts/validate-clean-checkout.ts'] },
  { name: 'test:scripts', command: 'bun', args: ['test', './scripts/__tests__'] },
  { name: 'artifacts:ax:check', command: 'bun', args: ['scripts/generate-ax-artifacts.ts', '--check'] },
];

interface TaskResult {
  readonly name: string;
  readonly ok: boolean;
  readonly ms: number;
  readonly output: string;
}

function runTask(task: ValidatorTask): Promise<TaskResult> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn(task.command, [...task.args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      resolve({
        name: task.name,
        ok: false,
        ms: Math.round(performance.now() - t0),
        output: err.message,
      });
    });
    child.on('close', (code) => {
      resolve({
        name: task.name,
        ok: code === 0,
        ms: Math.round(performance.now() - t0),
        output: output.trim(),
      });
    });
  });
}

async function main(): Promise<void> {
  const defaultConcurrency = process.env.CI ? 8 : 4;
  const envConcurrency = Number.parseInt(process.env.NEXTRUSH_VALIDATOR_CONCURRENCY ?? '', 10);
  const concurrency =
    Number.isFinite(envConcurrency) && envConcurrency > 0 ? envConcurrency : defaultConcurrency;

  const t0 = performance.now();
  const results: TaskResult[] = [];
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < PARALLEL_VALIDATORS.length) {
      const task = PARALLEL_VALIDATORS[cursor++];
      const result = await runTask(task);
      results.push(result);
      const badge = result.ok ? 'PASS' : 'FAIL';
      console.log(`[${badge}] ${result.name} (${String(result.ms)}ms)`);
      if (!result.ok && result.output) {
        console.error(`--- ${task.name} ---\n${result.output}\n`);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, PARALLEL_VALIDATORS.length) }, () => worker())
  );

  for (const task of EXCLUSIVE_VALIDATORS) {
    const result = await runTask(task);
    results.push(result);
    const badge = result.ok ? 'PASS' : 'FAIL';
    console.log(`[${badge}] ${result.name} (${String(result.ms)}ms)`);
    if (!result.ok && result.output) {
      console.error(`--- ${task.name} ---\n${result.output}\n`);
    }
  }

  const wallMs = Math.round(performance.now() - t0);
  const failed = results.filter((r) => !r.ok);
  console.log(
    `\nValidators completed: ${String(results.length - failed.length)}/${String(results.length)} passed in ${(wallMs / 1000).toFixed(2)}s (concurrency=${String(concurrency)}).`
  );
  if (failed.length > 0) {
    console.error(`Failed validators: ${failed.map((f) => f.name).join(', ')}`);
    process.exitCode = 1;
  }
}

await main();
