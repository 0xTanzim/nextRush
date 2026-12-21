import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

import { parseArgs, suggestClosest } from '../../core/args.js';
import { UsageError } from '../../core/cli-error.js';
import { ROOT_DIR } from '../../core/paths.js';

const SPEC = { values: ['profile', 'time', 'runs'], booleans: ['rotate', 'json'] };

function run(script, args) {
  return spawnSync(process.execPath, [join(ROOT_DIR, script), ...args], { encoding: 'utf8', timeout: 20_000 });
}

test('strict parseArgs accepts declared value and boolean flags, in both spellings', () => {
  assert.deepEqual({ ...parseArgs(['--profile', 'full', '--time=5s', '--rotate'], SPEC) }, {
    profile: 'full',
    time: '5s',
    rotate: true,
  });
});

test('strict parseArgs rejects an unknown flag and suggests the closest declared one', () => {
  assert.throws(
    () => parseArgs(['--profle', 'full'], SPEC),
    (error) => error instanceof UsageError && /--profle/.test(error.message) && /--profile/.test(error.message)
  );
});

test('strict parseArgs rejects an unknown flag with no near match without inventing a suggestion', () => {
  assert.throws(
    () => parseArgs(['--zzzzzzzz'], SPEC),
    (error) => error instanceof UsageError && !/did you mean/i.test(error.message)
  );
});

test('strict parseArgs rejects a value flag with no value instead of recording `true`', () => {
  assert.throws(() => parseArgs(['--time'], SPEC), (error) => error instanceof UsageError && /--time.*value/.test(error.message));
  assert.throws(() => parseArgs(['--time', '--rotate'], SPEC), (error) => error instanceof UsageError && /--time.*value/.test(error.message));
});

test('strict parseArgs rejects a value attached to a boolean flag, in either spelling', () => {
  assert.throws(() => parseArgs(['--rotate=false'], SPEC), (error) => error instanceof UsageError && /--rotate/.test(error.message));
  assert.throws(() => parseArgs(['--rotate', 'extra'], SPEC), (error) => error instanceof UsageError && /extra/.test(error.message));
});

test('strict parseArgs rejects a stray positional argument', () => {
  assert.throws(() => parseArgs(['full'], SPEC), (error) => error instanceof UsageError && /full/.test(error.message));
});

test('parseArgs without a spec throws TypeError (no lenient legacy mode)', () => {
  assert.throws(() => parseArgs(['--anything', 'goes', '--flag']), TypeError);
});

test('suggestClosest returns the nearest candidate within two edits, else null', () => {
  assert.equal(suggestClosest('profle', ['profile', 'scenario']), 'profile');
  assert.equal(suggestClosest('inprc', ['inproc', 'cold']), 'inproc');
  assert.equal(suggestClosest('qqqqqq', ['profile', 'scenario']), null);
});

test('G7: run.js exits 2 on a misspelled flag instead of silently running the default profile', () => {
  const result = run('scripts/run.js', ['--profle', 'full']);
  assert.equal(result.status, 2, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.match(result.stderr, /--profle/);
  assert.match(result.stderr, /--profile/);
  assert.doesNotMatch(result.stdout, /NextRush Professional Benchmark/, 'no measurement may start');
});

test('G7: run.js exits 2 on a value flag with no value and on a stray argument', () => {
  assert.equal(run('scripts/run.js', ['--duration']).status, 2);
  assert.equal(run('scripts/run.js', ['--rotate', 'extra']).status, 2);
});

test('G7: run.js --help still exits 0', () => {
  const result = run('scripts/run.js', ['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--results-dir/);
});

test('G7: dev-check exits 2 on a misspelled stage instead of reporting an empty pass', () => {
  const result = run('suites/dev-check/check.mjs', ['inprc']);
  assert.equal(result.status, 2, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.match(result.stderr, /inprc/);
  assert.match(result.stderr, /inproc/);
  assert.doesNotMatch(result.stdout, /PASS\s+0/);
});

test('G7: dev-check exits 2 on an unknown flag, a bad runtime, and a flag missing its value', () => {
  assert.equal(run('suites/dev-check/check.mjs', ['inproc', '--bult']).status, 2);
  assert.equal(run('suites/dev-check/check.mjs', ['inproc', '--rt', 'bunn']).status, 2);
  assert.equal(run('suites/dev-check/check.mjs', ['inproc', '--rt']).status, 2);
});

test('G2: run.js exits 2 on a duration wrk cannot run, before any server starts', () => {
  for (const args of [['--duration', '1.5s'], ['--warmup', '500ms'], ['--scenario-warmup', 'abc']]) {
    const result = run('scripts/run.js', args);
    assert.equal(result.status, 2, `${args.join(' ')}\n${result.stdout}${result.stderr}`);
    assert.match(result.stderr, new RegExp(args[0]));
    assert.doesNotMatch(result.stdout, /NextRush Professional Benchmark/);
  }
});

test('G7: run.js reports every bad value as a usage error (exit 2), never as a gate failure (exit 1)', () => {
  const cases = [
    ['--profile', 'nope'],
    ['--tool', 'wrk', '--scenario', 'nope'],
    ['--tool', 'wrk', '--runs', 'abc'],
    ['--tool', 'wrk', '--connections', '64,abc'],
    ['--tool', 'wkr'],
    ['--tool', 'wrk', '--frameworks', 'not-a-framework'],
    ['--tool', 'wrk', '--duration', 'abc'],
  ];
  for (const args of cases) {
    const result = run('scripts/run.js', args);
    assert.equal(result.status, 2, `${args.join(' ')} -> exit ${result.status}\n${result.stdout}${result.stderr}`);
    assert.doesNotMatch(result.stdout, /NextRush Professional Benchmark/);
  }
});
