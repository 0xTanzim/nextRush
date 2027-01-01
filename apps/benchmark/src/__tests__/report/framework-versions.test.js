import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FRAMEWORKS, isTargetFramework } from '../../../catalog/frameworks.js';
import { resolveFrameworkVersions, versionPackagesOf } from '../../report/versions.js';

test('every catalog entry says where its version comes from, so a new framework needs no edit outside the catalog', () => {
  for (const [id, framework] of Object.entries(FRAMEWORKS)) {
    const source = framework.version;
    assert.ok(source, `${id} declares no version source`);
    const kinds = ['package', 'workspace', 'runtime'].filter((kind) => source[kind] !== undefined);
    assert.equal(kinds.length, 1, `${id} must declare exactly one of package, workspace, runtime`);
  }
});

test('the packages whose installed version is read come from the catalog, de-duplicated', () => {
  assert.deepEqual(versionPackagesOf(FRAMEWORKS), [
    '@nestjs/core',
    '@nestjs/platform-node',
    'fastify',
    'hono',
    '@hono/node-server',
    'elysia',
    '@elysia/node',
    'koa',
    'express',
  ]);
});

test('a framework added to the catalog gets its version resolved with no change to versions.js', () => {
  const frameworks = { rocket: { name: 'Rocket', runtime: 'node', version: { package: 'rocket-http' } } };
  assert.deepEqual(versionPackagesOf(frameworks), ['rocket-http']);
  assert.deepEqual(resolveFrameworkVersions({ frameworks, installedVersions: { 'rocket-http': '3.1.4' } }), {
    rocket: '3.1.4',
  });
  assert.deepEqual(
    resolveFrameworkVersions({ frameworks, devDependencies: { 'rocket-http': '^3.0.0' } }),
    { rocket: '3.0.0' }
  );
  assert.deepEqual(resolveFrameworkVersions({ frameworks, devDependencies: { 'rocket-http': 'workspace:*' } }), {});
});

test('a baseline reports the runtime version under the label its catalog entry declares', () => {
  const frameworks = {
    'raw-deno': { runtime: 'deno', isBaseline: true, version: { runtime: 'deno', label: 'Deno' } },
  };
  assert.deepEqual(resolveFrameworkVersions({ frameworks, runtimeVersions: { deno: '2.1.0' } }), {
    'raw-deno': 'Deno v2.1.0',
  });
  assert.deepEqual(resolveFrameworkVersions({ frameworks }), {});
});

test('the existing node and bun arguments still feed the node and bun baselines', () => {
  const versions = resolveFrameworkVersions({ nodeVersion: 'v26.4.0', bunVersion: 'v1.4.5', nextrushVersion: '4.0.0' });
  assert.equal(versions['raw-node'], 'Node v26.4.0');
  assert.equal(versions['raw-bun'], 'Bun v1.4.5');
  assert.equal(versions['nextrush-node'], '4.0.0 (workspace)');
  assert.equal(versions['nextrush-bun'], '4.0.0 (workspace)');
});

test('target detection reads the catalog flag, not a name prefix', () => {
  assert.equal(isTargetFramework('nextrush-node'), true);
  assert.equal(isTargetFramework('nextrush-bun'), true);
  assert.equal(isTargetFramework('hono'), false);
  assert.equal(isTargetFramework('nextrush-unregistered'), false);
});
