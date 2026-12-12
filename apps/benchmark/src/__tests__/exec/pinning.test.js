import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

import { CODE_DIRS, ROOT_DIR } from '../../core/paths.js';
import { wrapWithTaskset } from '../../exec/pinning.js';
import { allocateClientOnlyPin, allocateServerOnlyPin } from '../../exec/system.js';
import { resolvePinning } from '../../cli/run-plan.js';

const linuxWithTaskset = { platform: 'linux', taskset: () => true, warn: () => {} };

test('allocateServerOnlyPin reserves the first core group on multi-core topologies', () => {
  const pins = allocateServerOnlyPin({ groups: [[0, 1], [2, 3], [4, 5]], logicalCpus: 6 });
  assert.equal(pins.serverPin, '2,3,4,5');
  assert.equal(pins.reservedPin, '0,1');
  assert.equal(pins.physicalCores, 3);
});

test('allocateServerOnlyPin spans both physical cores on a 4-vCPU VM', () => {
  const pins = allocateServerOnlyPin({ groups: [[0, 2], [1, 3]], logicalCpus: 4 });
  assert.equal(pins.serverPin, '1-3');
  assert.equal(pins.reservedPin, '0');
});

test('allocateServerOnlyPin falls back to logical CPUs without topology', () => {
  assert.equal(allocateServerOnlyPin({ groups: [], logicalCpus: 4 }).serverPin, '1-3');
  assert.equal(allocateServerOnlyPin({ groups: [[0]], logicalCpus: 1 }).serverPin, null);
});

test('allocateClientOnlyPin reserves CPU 0 and uses the rest', () => {
  assert.deepEqual(allocateClientOnlyPin({ logicalCpus: 4 }), {
    clientPin: '1-3',
    reservedPin: '0',
    logicalCpus: 4,
  });
  assert.equal(allocateClientOnlyPin({ logicalCpus: 2 }).clientPin, '1');
  assert.equal(allocateClientOnlyPin({ logicalCpus: 1 }).clientPin, null);
});

test('resolvePinning in remote mode pins only the client side locally', () => {
  const pins = resolvePinning({}, { env: { REMOTE_AGENT_URL: 'http://server:8081' } });
  assert.equal(pins.pinCores, null);
  assert.equal(pins.clientPinCores, allocateClientOnlyPin().clientPin);
  assert.equal(pins.sharesPhysicalCore, false);
});

test('resolvePinning explicit pins win in remote mode', () => {
  const pins = resolvePinning(
    { pin: '2', 'client-pin': '0,1' },
    { env: { REMOTE_AGENT_URL: 'http://server:8081' } }
  );
  assert.equal(pins.pinCores, '2');
  assert.equal(pins.clientPinCores, '0,1');
});

test('resolvePinning honours no-pin in remote mode', () => {
  const pins = resolvePinning({ 'no-pin': true }, { env: { REMOTE_AGENT_URL: 'http://server:8081' } });
  assert.equal(pins.pinCores, null);
  assert.equal(pins.clientPinCores, null);
});

test('wrapWithTaskset prefixes the command with taskset and the CPU list on Linux', () => {
  assert.deepEqual(wrapWithTaskset('wrk', ['-t2', 'http://x'], '1,2', linuxWithTaskset), {
    command: 'taskset',
    args: ['-c', '1,2', 'wrk', '-t2', 'http://x'],
    pinned: true,
  });
});

test('wrapWithTaskset leaves the command alone when no CPUs were requested', () => {
  assert.deepEqual(wrapWithTaskset('wrk', ['a'], null, linuxWithTaskset), { command: 'wrk', args: ['a'], pinned: false });
  assert.deepEqual(wrapWithTaskset('wrk', ['a'], '', linuxWithTaskset), { command: 'wrk', args: ['a'], pinned: false });
});

test('wrapWithTaskset says so out loud when pinning was requested but cannot be honoured', () => {
  for (const options of [
    { platform: 'darwin', taskset: () => true },
    { platform: 'linux', taskset: () => false },
  ]) {
    const warnings = [];
    const wrapped = wrapWithTaskset('oha', ['x'], '3', { ...options, warn: (message) => warnings.push(message), label: 'Client' });
    assert.deepEqual(wrapped, { command: 'oha', args: ['x'], pinned: false });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Client.*pinning requested.*unpinned/);
  }
});

function sourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (['node_modules', '.out', '.generated', 'results', '__tests__'].includes(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
    else if (/\.(js|mjs)$/.test(entry)) files.push(path);
  }
  return files;
}

test("building a taskset command line lives in one place", () => {
  const offenders = CODE_DIRS.flatMap((dir) => sourceFiles(join(ROOT_DIR, dir)))
    .filter((file) => !file.endsWith(join('src', 'exec', 'pinning.js')))
    .filter((file) => /command\s*=\s*'taskset'|\['-c',\s*String\(\w*[Pp]in|\['taskset'/.test(readFileSync(file, 'utf8')))
    .map((file) => relative(ROOT_DIR, file));
  assert.deepEqual(offenders, []);
});
