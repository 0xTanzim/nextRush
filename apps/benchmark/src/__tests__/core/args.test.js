import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseArgs } from '../../core/args.js';

test('parseArgs accepts both separated and equals-separated values with an explicit spec', () => {
  const originalArgv = process.argv;
  const spec = { values: ['connections', 'duration', 'tool'], booleans: ['compare'] };
  process.argv = [
    'node',
    'run.js',
    '--connections=256',
    '--duration=5s',
    '--tool',
    'wrk',
    '--compare',
  ];

  try {
    assert.deepEqual(
      { ...parseArgs(undefined, spec) },
      {
        connections: '256',
        duration: '5s',
        tool: 'wrk',
        compare: true,
      }
    );
  } finally {
    process.argv = originalArgv;
  }
});

test('parseArgs requires an explicit flag spec', () => {
  assert.throws(() => parseArgs(['--anything']), TypeError);
});
