import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { FRAMEWORKS } from '../../../catalog/frameworks.js';
import { selectFrameworkIds } from '../../cli/framework-selection.js';
import { renderHelp } from '../../cli/run-cli.js';
import {
  DEFAULT_RUNTIME,
  RUNTIME_REGISTRY,
  doctorRuntimeSpecs,
  getRuntime,
  registerRuntime,
  runtimeCapabilities,
  runtimeForServerFile,
  runtimeIds,
  runtimeOf,
  unregisterRuntime,
} from '../../exec/runtimes.js';
import { startServer } from '../../exec/server.js';

const added = [];
afterEach(() => {
  while (added.length > 0) unregisterRuntime(added.pop());
});

test('node, bun, deno and binary are registered, and node is the default', () => {
  assert.deepEqual(runtimeIds(), ['node', 'bun', 'deno', 'binary']);
  assert.equal(DEFAULT_RUNTIME, 'node');
  assert.equal(runtimeOf({}), 'node');
  assert.equal(runtimeOf({ runtime: 'bun' }), 'bun');
});

test('every registered framework names a registered runtime', () => {
  for (const [id, framework] of Object.entries(FRAMEWORKS)) {
    assert.ok(Object.hasOwn(RUNTIME_REGISTRY, runtimeOf(framework)), `${id} uses an unregistered runtime`);
  }
});

test('node builds the V8 flags and the optional diagnostics flags; bun and binary ignore them', () => {
  const node = getRuntime('node').launch('/s/app.js', { traceGc: true, inspectPort: 9229, cpuProfDir: '/tmp/p' });
  assert.equal(node.command, 'node');
  assert.ok(node.args.includes('--expose-gc'));
  assert.ok(node.args.includes('--trace-gc'));
  assert.ok(node.args.includes('--inspect=9229'));
  assert.deepEqual(node.args.slice(-3), ['--cpu-prof', '--cpu-prof-dir=/tmp/p', '/s/app.js']);

  assert.deepEqual(getRuntime('bun').launch('/s/app.js', { traceGc: true }), { command: 'bun', args: ['run', '/s/app.js'] });
  assert.deepEqual(getRuntime('binary').launch('/s/app'), { command: '/s/app', args: [] });
  assert.deepEqual(getRuntime('deno').launch('/s/app.ts'), {
    command: 'deno',
    args: ['run', '--allow-all', '--quiet', '/s/app.ts'],
  });
});

test('only node declares the diagnostics capabilities that profile.js relies on', () => {
  assert.deepEqual({ ...runtimeCapabilities('node') }, { traceGc: true, inspect: true, cpuProfile: true });
  assert.deepEqual({ ...runtimeCapabilities('bun') }, { traceGc: false, inspect: false, cpuProfile: false });
  assert.deepEqual({ ...runtimeCapabilities('nope') }, { traceGc: false, inspect: false, cpuProfile: false });
});

test('a server file is attributed to the runtime of its folder, and to node otherwise', () => {
  assert.equal(runtimeForServerFile('bun/raw-bun.js'), 'bun');
  assert.equal(runtimeForServerFile('node/express.js'), 'node');
  assert.equal(runtimeForServerFile('custom/thing.js'), 'node');
  assert.equal(runtimeForServerFile('thing.js'), 'node');
});

test('an unknown runtime fails loudly instead of silently running under node', async () => {
  assert.throws(() => getRuntime('python'), /Unknown runtime "python"\. Available: node, bun, deno, binary/);
  await assert.rejects(
    () => startServer('node/raw-node.js', 18999, { runtime: 'python' }),
    /Unknown runtime "python"/
  );
});

test('a runtime registered at runtime is selectable by --rt, shown in --help, and checked by the doctor', () => {
  registerRuntime({
    id: 'workerd',
    doctor: { binary: 'workerd', purpose: 'Workers targets' },
    launch: (serverPath) => ({ command: 'workerd', args: ['serve', serverPath] }),
  });
  added.push('workerd');
  const frameworks = { ...FRAMEWORKS, edge: { name: 'Edge', file: 'workerd/edge.js', runtime: 'workerd' } };

  assert.deepEqual(selectFrameworkIds({ args: { rt: 'workerd' }, profileName: 'quick', frameworks }), ['edge']);
  assert.match(renderHelp(), /--rt <node\|bun\|deno\|binary\|workerd>/);
  assert.ok(doctorRuntimeSpecs().some((spec) => spec.id === 'workerd' && spec.binary === 'workerd'));
});

test('--rt prefers the default comparison set within any runtime, not only node', () => {
  const frameworks = {
    a: { runtime: 'bun' },
    b: { runtime: 'bun' },
    c: { runtime: 'bun' },
  };
  assert.deepEqual(
    selectFrameworkIds({ args: { rt: 'bun' }, profileName: 'quick', frameworks, defaultFrameworks: ['c', 'a', 'x'] }),
    ['c', 'a']
  );
  assert.deepEqual(selectFrameworkIds({ args: { rt: 'bun' }, profileName: 'quick', frameworks }), ['a', 'b', 'c']);
});

test('registerRuntime rejects malformed and duplicate runtimes', () => {
  assert.throws(() => registerRuntime({ id: 'x' }), /must provide \{ id, launch/);
  assert.throws(() => registerRuntime({ id: 'node', launch: () => ({}) }), /already registered/);
});
