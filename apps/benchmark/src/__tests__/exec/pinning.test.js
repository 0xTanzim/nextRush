import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

import { CODE_DIRS, ROOT_DIR } from '../../core/paths.js';
import { resolvePinning } from '../../cli/run-plan.js';
import { wrapWithTaskset } from '../../exec/pinning.js';

const linuxWithTaskset = { platform: 'linux', taskset: () => true, warn: () => {} };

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

test('resolvePinning skips single-machine disjoint pinning on dedicated two-machine clients', () => {
  const result = resolvePinning({}, { platform: 'linux', env: { REMOTE_AGENT_URL: 'http://10.77.1.33:8081' } });
  assert.deepEqual(result, { pinCores: null, clientPinCores: null, sharesPhysicalCore: false });
});
