import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ROOT_DIR } from '../../core/paths.js';

test('run.js records a parity outcome (validated / skipped-with-reason) into runConfiguration', () => {
  const source = readFileSync(`${ROOT_DIR}/scripts/run.js`, 'utf-8');

  assert.match(
    source,
    /parity\s*:/,
    'runConfiguration (or the report object) must carry a `parity` field describing whether validation ran'
  );
});
