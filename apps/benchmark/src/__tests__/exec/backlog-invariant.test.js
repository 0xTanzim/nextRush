import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ROOT_DIR } from '../../core/paths.js';
import { LISTEN_BACKLOG } from '../../../catalog/constants.js';

test("the harness's LISTEN_BACKLOG matches @nextrush/adapter-node's own DEFAULT_LISTEN_BACKLOG", () => {
  const adapterSource = readFileSync(
    `${ROOT_DIR}/../../packages/adapters/node/src/adapter.ts`,
    'utf-8'
  );
  const match = adapterSource.match(/DEFAULT_LISTEN_BACKLOG\s*=\s*(\d+)/);
  assert.ok(match, 'DEFAULT_LISTEN_BACKLOG constant must still exist in the adapter source');

  const adapterDefault = Number(match[1]);
  assert.equal(
    LISTEN_BACKLOG,
    adapterDefault,
    'the harness assumes nextrush-node inherits this exact backlog from the adapter default ' +
      "without passing it explicitly — if the adapter's default ever changes, this benchmark's " +
      'backlog-parity claim (bench:validate) silently becomes false for NextRush specifically'
  );
});
