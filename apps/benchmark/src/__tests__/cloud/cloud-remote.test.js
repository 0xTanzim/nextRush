import assert from 'node:assert/strict';
import { test } from 'node:test';

import { REMOTE_TOOLCHAIN, buildAndRunScript, setupScript } from '../../cloud/cloud-remote.js';

test('the remote toolchain pins the same versions this repository benchmarks with', () => {
  const script = setupScript();
  for (const version of Object.values(REMOTE_TOOLCHAIN)) assert.ok(script.includes(version), version);
  assert.match(script, /^#!\/bin\/bash\nset -euo pipefail/);
});

test('the setup script carries no credentials and never opens a listener', () => {
  const script = setupScript();
  assert.doesNotMatch(script, /AWS_|SECRET|TOKEN|aws configure/i);
  assert.doesNotMatch(script, /nc -l|python -m http/);
});

test('the run script builds before measuring and records the doctor report', () => {
  const script = buildAndRunScript({ benchArgs: '--publish --suite core --rt node' });
  assert.ok(script.indexOf('turbo run build') < script.indexOf('scripts/run.js'));
  assert.match(script, /doctor\.js --json/);
  assert.match(script, /scripts\/run\.js --publish --suite core --rt node/);
});
