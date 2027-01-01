import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  REMOTE_TOOLCHAIN,
  buildAndRunScript,
  buildTwoMachineClientScript,
  buildTwoMachineServerScript,
  setupScript,
} from '../../cloud/cloud-remote.js';

test('the remote toolchain pins the same versions this repository benchmarks with', () => {
  const script = setupScript();
  for (const version of Object.values(REMOTE_TOOLCHAIN)) assert.ok(script.includes(version), version);
  assert.match(script, /^#!\/bin\/bash\nset -euo pipefail/);
  assert.match(script, /node_arch="arm64"/);
});

test('setupScript isolates Node vs Bun and client vs server roles cleanly', () => {
  const nodeServer = setupScript(REMOTE_TOOLCHAIN, { runtime: 'node', role: 'server' });
  assert.equal(nodeServer.includes('bun.sh/install'), false);
  assert.equal(nodeServer.includes('github.com/wg/wrk'), false);
  assert.equal(nodeServer.includes('nodejs.org/dist'), true);

  const bunServer = setupScript(REMOTE_TOOLCHAIN, { runtime: 'bun', role: 'server' });
  assert.equal(bunServer.includes('bun.sh/install'), true);
  assert.equal(bunServer.includes('github.com/wg/wrk'), false);

  const clientOnly = setupScript(REMOTE_TOOLCHAIN, { runtime: 'node', role: 'client' });
  assert.equal(clientOnly.includes('github.com/wg/wrk'), true);
  assert.equal(clientOnly.includes('hatoo/oha'), true);
  assert.equal(clientOnly.includes('bun.sh/install'), false);
});

test('two-machine server and client scripts wire runtime lock, health wait, real TTL, and remote shutdown', () => {
  const server = buildTwoMachineServerScript({ agentToken: 'tok123', runtime: 'bun', ttlMinutes: 300, autoShutdown: true });
  assert.match(server, /shutdown -h \+300/);
  assert.match(server, /NB_AGENT_TOKEN="tok123" NB_RUNTIME_LOCK="bun" node scripts\/remote-server-agent\.js/);

  const client = buildTwoMachineClientScript({
    benchArgs: '--publish --suite core --rt bun',
    runId: 'nb-bun-test',
    serverHost: '10.77.1.10',
    agentToken: 'tok123',
    s3Bucket: 'my-bucket',
  });
  assert.match(client, /http:\/\/10\.77\.1\.10:8081\/health/);
  assert.match(client, /TARGET_HOST="10\.77\.1\.10" REMOTE_AGENT_URL="http:\/\/10\.77\.1\.10:8081" NB_AGENT_TOKEN="tok123"/);
  assert.match(client, /systemd-run --user --scope --unit "nextrush-bench-nb-bun-test-driver-\$\$\.scope"/);
  assert.match(client, /loginctl enable-linger/);
  assert.match(server, /loginctl enable-linger/);
  assert.match(client, /http:\/\/10\.77\.1\.10:8081\/shutdown/);
});

test('the setup script carries no credentials and never opens a listener', () => {
  const script = setupScript();
  assert.doesNotMatch(script, /AWS_|SECRET|TOKEN|aws configure/i);
  assert.doesNotMatch(script, /nc -l|python -m http/);
});

test('the run script builds the full workspace before measuring and records the doctor report', () => {
  const script = buildAndRunScript({ benchArgs: '--publish --suite core --rt node', smokeFirst: true });
  assert.ok(script.indexOf('turbo run build') < script.indexOf('scripts/run.js'));
  assert.equal(script.includes('--filter="nextrush-benchmark^..."'), false);
  assert.match(script, /turbo run build --filter="!website"/);
  assert.match(script, /--frameworks nextrush-node --scenario hello-world/);
  assert.match(script, /doctor\.js --json/);
  assert.match(script, /scripts\/run\.js --publish --suite core --rt node/);

  const bunScript = buildAndRunScript({ benchArgs: '--publish --suite core --rt bun', smokeFirst: true });
  assert.match(bunScript, /--frameworks nextrush-bun --scenario hello-world/);
  assert.equal(bunScript.includes('--frameworks nextrush-node --scenario hello-world'), false);
});
