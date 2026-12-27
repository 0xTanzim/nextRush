import assert from 'node:assert/strict';
import test from 'node:test';

import { UsageError } from '../../../../src/core/cli-error.js';
import { parseCheckArgv } from '../check-argv.mjs';

test('no arguments selects the default stage set on bun', () => {
  assert.deepEqual(parseCheckArgv([]), { stages: [], rt: 'bun', built: false, entry: undefined });
});

test('stage names, --rt and --built are parsed in any order', () => {
  assert.deepEqual(parseCheckArgv(['--built', 'cold', 'inproc', '--rt', 'node']), {
    stages: ['cold', 'inproc'],
    rt: 'node',
    built: true,
    entry: undefined,
  });
});

test('G7: the value after --entry is the entry name, never a stage', () => {
  const parsed = parseCheckArgv(['profile', '--entry', 'inproc-nextrush-mw']);
  assert.deepEqual(parsed.stages, ['profile']);
  assert.equal(parsed.entry, 'inproc-nextrush-mw');
});

test('G7: --entry is only valid together with the profile stage', () => {
  assert.throws(() => parseCheckArgv(['inproc', '--entry', 'x']), (error) => error instanceof UsageError && /profile/.test(error.message));
});

test('G7: an unknown stage is rejected with a suggestion', () => {
  assert.throws(
    () => parseCheckArgv(['inprc']),
    (error) => error instanceof UsageError && /inprc/.test(error.message) && /inproc/.test(error.message)
  );
});

test('G7: a bare runtime name is not a stage', () => {
  assert.throws(() => parseCheckArgv(['node']), (error) => error instanceof UsageError);
});

test('G7: unknown flags, bad runtimes and missing values are rejected', () => {
  assert.throws(() => parseCheckArgv(['--bult']), (error) => error instanceof UsageError && /--built/.test(error.message));
  assert.throws(() => parseCheckArgv(['--rt', 'bunn']), (error) => error instanceof UsageError && /bunn/.test(error.message));
  assert.throws(() => parseCheckArgv(['--rt']), (error) => error instanceof UsageError && /--rt/.test(error.message));
  assert.throws(() => parseCheckArgv(['profile', '--entry']), (error) => error instanceof UsageError && /--entry/.test(error.message));
});

test('every documented stage is accepted', () => {
  for (const stage of ['all', 'bundle', 'cold', 'inproc', 'wire', 'probe', 'bookkeeping', 'hygiene', 'edge', 'profile']) {
    assert.deepEqual(parseCheckArgv([stage]).stages, [stage]);
  }
});
