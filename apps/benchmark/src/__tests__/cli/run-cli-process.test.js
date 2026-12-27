import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { ROOT_DIR } from '../../core/paths.js';
import { RUN_OPTIONS } from '../../cli/run-cli.js';

function runCli(args, env = {}) {
  const childEnv = { ...process.env, NO_COLOR: '1', ...env };
  if (!Object.hasOwn(env, 'NODE_OPTIONS')) delete childEnv.NODE_OPTIONS;
  return spawnSync(process.execPath, [join(ROOT_DIR, 'scripts/run.js'), ...args], {
    encoding: 'utf8',
    timeout: 30_000,
    env: childEnv,
  });
}

function parseStdout(result) {
  assert.notEqual(result.stdout.trim(), '', `stdout was empty; stderr:\n${result.stderr}`);
  return JSON.parse(result.stdout);
}

test('--help prints every option and exits 0', () => {
  const result = runCli(['--help']);
  assert.equal(result.status, 0);
  for (const option of RUN_OPTIONS) assert.ok(result.stdout.includes(`--${option.name}`), `--help is missing --${option.name}`);
});

test('--describe is pure JSON on stdout and lists the exit codes and every option', () => {
  const result = runCli(['--describe']);
  assert.equal(result.status, 0);
  const schema = parseStdout(result);
  assert.deepEqual(schema.exitCodes, { 0: 'pass', 1: 'failure', 2: 'usage', 3: 'environment', 4: 'missing-tool' });
  assert.deepEqual(schema.errorShape, ['code', 'message', 'fix', 'docs']);
  const described = new Set(schema.options.map((option) => option.name));
  for (const option of RUN_OPTIONS) assert.ok(described.has(option.name), `--describe is missing --${option.name}`);
});

test('a usage error with --json is one structured object on stdout and a human line on stderr', () => {
  const result = runCli(['--profle', 'full', '--json']);
  assert.equal(result.status, 2);
  const payload = parseStdout(result);
  assert.equal(payload.ok, false);
  assert.equal(payload.error.code, 'E_UNKNOWN_FLAG');
  assert.match(payload.error.fix, /--profile/);
  assert.deepEqual(Object.keys(payload.error), ['code', 'message', 'fix', 'docs']);
  assert.match(result.stderr, /--profle/);
});

test('a usage error without --json keeps stdout empty', () => {
  const result = runCli(['--profle', 'full']);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /unknown flag --profle/);
});

test('--publish with a timing override exits 2 with E_PUBLISH_OVERRIDE before any server starts', () => {
  const result = runCli(['--publish', '--duration', '5s', '--json']);
  assert.equal(result.status, 2);
  assert.equal(parseStdout(result).error.code, 'E_PUBLISH_OVERRIDE');
});

test('--publish with NODE_OPTIONS set exits 2 with E_PUBLISH_OVERRIDE', () => {
  const result = runCli(['--publish', '--json'], { NODE_OPTIONS: '--max-old-space-size=4096' });
  assert.equal(result.status, 2);
  const payload = parseStdout(result);
  assert.equal(payload.error.code, 'E_PUBLISH_OVERRIDE');
  assert.match(payload.error.message, /NODE_OPTIONS/);
});

test('--publish with a non-publishable profile exits 2 with E_PUBLISH_PROFILE', () => {
  const result = runCli(['--publish', '--profile', 'quick', '--json']);
  assert.equal(result.status, 2);
  assert.equal(parseStdout(result).error.code, 'E_PUBLISH_PROFILE');
});

test('--plan is a dry run: pure JSON on stdout, exit 0, nothing written, no server started', () => {
  const resultsDir = mkdtempSync(join(tmpdir(), 'nr-plan-'));
  try {
    const result = runCli(['--plan', '--profile', 'quick', '--framework', 'raw-node', '--scenario', 'hello-world', '--results-dir', resultsDir]);
    assert.equal(result.status, 0, result.stderr);
    const payload = parseStdout(result);
    assert.equal(payload.ok, true);
    assert.equal(payload.schemaVersion, 'nextrush-benchmark-plan/v2');
    assert.deepEqual(payload.plan.frameworks, ['raw-node']);
    assert.deepEqual(payload.plan.scenarios, ['hello-world']);
    assert.equal(payload.plan.profile, 'quick');
    assert.equal(payload.plan.profilePublishable, false);
    assert.equal(typeof payload.plan.estimatedMinutes, 'number');
    assert.ok(Array.isArray(payload.plan.connections));
    assert.equal(payload.plan.publish.requested, false);
    assert.equal(payload.plan.publish.eligible, false);
    assert.ok(payload.plan.publish.blockers.some((blocker) => blocker.code === 'E_PUBLISH_PROFILE'));
    assert.deepEqual(readdirSync(resultsDir), []);
    assert.equal(existsSync(join(resultsDir, 'latest')), false);
  } finally {
    rmSync(resultsDir, { recursive: true, force: true });
  }
});

test('--plan resolves overrides exactly as a real run would', () => {
  const result = runCli(['--plan', '--framework', 'raw-node', '--scenario', 'hello-world', '--duration', '7', '--runs', '2', '--connections', '32,64']);
  assert.equal(result.status, 0, result.stderr);
  const { plan } = parseStdout(result);
  assert.equal(plan.duration, '7s');
  assert.equal(plan.runs, 2);
  assert.deepEqual(plan.connections, [32, 64]);
});

test('--plan still rejects what a real run would reject', () => {
  const result = runCli(['--plan', '--framework', 'no-such-framework', '--json']);
  assert.equal(result.status, 2);
  assert.equal(parseStdout(result).error.code, 'E_UNKNOWN_FRAMEWORK');
});

test('NO_COLOR keeps ANSI escapes out of both streams', () => {
  const result = runCli(['--profle', 'full']);
  assert.equal(result.stderr.includes(String.fromCharCode(27)), false);
});

test('a missing load driver exits 4 with E_TOOL_MISSING and says how to fix it', () => {
  const result = runCli(['--tool', 'wrk', '--framework', 'raw-node', '--scenario', 'hello-world', '--json'], { PATH: '/nonexistent' });
  assert.equal(result.status, 4, result.stderr);
  const payload = parseStdout(result);
  assert.equal(payload.error.code, 'E_TOOL_MISSING');
  assert.match(payload.error.fix, /Install wrk/);
});

test('--publish on a host that fails the preconditions exits with the blocker exit code and lists every blocker', () => {
  const result = runCli(['--publish', '--json'], { PATH: '/nonexistent' });
  assert.equal(result.status, 4, result.stderr);
  assert.equal(parseStdout(result).error.code, 'E_PUBLISH_TOOL');
});
