import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { ROOT_DIR } from '../../core/paths.js';
import {
  REMOTE_AGENT_SCHEMA_V2,
  combineRemoteCellEvidence,
  computeClockSync,
} from '../../core/remote-protocol.js';

test('computeClockSync computes NTP 4-timestamp median offset and RTT/2 uncertainty', () => {
  const sync = computeClockSync([
    { t1: 1000, t2: 1060, t3: 1062, t4: 1022 },
    { t1: 2000, t2: 2055, t3: 2057, t4: 2012 },
    { t1: 3000, t2: 3080, t3: 3082, t4: 3062 },
  ]);
  assert.equal(sync.method, 'ntp_4ts_median');
  assert.equal(sync.sampleCount, 3);
  assert.equal(sync.rttMs, 20);
  assert.equal(sync.uncertaintyMs, 10);
  assert.equal(sync.offsetMs, 50);
});

test('combineRemoteCellEvidence fails closed on server contamination, missing evidence, clock uncertainty, and restart', () => {
  const cleanClient = { validity: { status: 'VALID', reasonCodes: [] } };
  const cleanServer = { validity: { status: 'VALID', reasonCodes: [] } };
  const dirtyServer = { validity: { status: 'INVALID_CONTAMINATED', reasonCodes: ['SERVER_FOREIGN_CPU_CONTENTION'] } };
  const dirtyClient = { validity: { status: 'INVALID_CONTAMINATED', reasonCodes: ['CLIENT_FOREIGN_CPU_CONTENTION'] } };

  const ok = combineRemoteCellEvidence(cleanClient, cleanServer, {
    mode: 'controlled',
    clockSync: { uncertaintyMs: 20 },
  });
  assert.equal(ok.status, 'VALID');
  assert.equal(ok.protocolVersion, REMOTE_AGENT_SCHEMA_V2);

  const srvDirty = combineRemoteCellEvidence(cleanClient, dirtyServer, {
    mode: 'controlled',
    clockSync: { uncertaintyMs: 20 },
  });
  assert.equal(srvDirty.status, 'INVALID_CONTAMINATED');
  assert.ok(srvDirty.reasonCodes.includes('REMOTE_SERVER_CONTAMINATED'));

  const cliDirty = combineRemoteCellEvidence(dirtyClient, cleanServer, {
    mode: 'controlled',
    clockSync: { uncertaintyMs: 20 },
  });
  assert.equal(cliDirty.status, 'INVALID_CONTAMINATED');
  assert.ok(cliDirty.reasonCodes.includes('REMOTE_CLIENT_CONTAMINATED'));

  const missing = combineRemoteCellEvidence(cleanClient, null, { mode: 'controlled' });
  assert.equal(missing.status, 'INCOMPLETE');
  assert.ok(missing.reasonCodes.includes('REMOTE_SERVER_EVIDENCE_MISSING'));

  const highUnc = combineRemoteCellEvidence(cleanClient, cleanServer, {
    mode: 'controlled',
    clockSync: { uncertaintyMs: 300 },
  });
  assert.equal(highUnc.status, 'DIAGNOSTIC_ONLY');
  assert.ok(highUnc.reasonCodes.includes('REMOTE_CLOCK_UNCERTAINTY_HIGH'));

  const restarted = combineRemoteCellEvidence(cleanClient, cleanServer, {
    mode: 'controlled',
    clockSync: { uncertaintyMs: 10 },
    serverBootIdChanged: true,
  });
  assert.equal(restarted.status, 'INVALID_CONTAMINATED');
  assert.ok(restarted.reasonCodes.includes('REMOTE_AGENT_RESTARTED'));
});

test('remote-server-agent.js awaits finalizeSessionMetrics before stopServer and passes expectedStarttime', () => {
  const src = readFileSync(join(ROOT_DIR, 'scripts/remote-server-agent.js'), 'utf8');
  assert.match(src, /await\s+finalizeSessionMetrics\(/);
  assert.match(src, /expectedStarttime/);
  assert.match(src, /\/v2\/cell\/begin/);
  assert.match(src, /\/v2\/cell\/end/);
  assert.match(src, /\/v2\/session\/heartbeat/);
});
