import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertBuiltOutputs,
  collectBuildFreshness,
  findStaleOutputs,
  workspaceClosure,
  workspaceDependencyNames,
} from '../../exec/built-outputs.js';

function makeTree(packages) {
  const root = mkdtempSync(join(tmpdir(), 'nr-built-'));
  for (const [name, pkg] of Object.entries(packages)) {
    const dir = join(root, 'packages', name);
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: pkg.name, main: './dist/index.js' }));
    writeFileSync(join(dir, 'src', 'index.ts'), 'export const x = 1;\n');
    if (pkg.output !== false) writeFileSync(join(dir, 'dist', 'index.js'), 'export const x = 1;\n');
  }
  return root;
}

test('returns every built package when the outputs are present', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' }, router: { name: '@nextrush/router' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const result = assertBuiltOutputs(root);
  assert.deepEqual(
    result.packages.map((pkg) => pkg.name),
    ['@nextrush/core', '@nextrush/router']
  );
  assert.deepEqual(result.stale, []);
});

test('throws with the missing path and the build command', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core', output: false } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  assert.throws(
    () => assertBuiltOutputs(root),
    (error) => /packages\/core\/dist\/index\.js/.test(error.message) && /pnpm build/.test(error.message)
  );
});

test('reports a source file newer than the built output as stale', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const output = join(root, 'packages', 'core', 'dist', 'index.js');
  const source = join(root, 'packages', 'core', 'src', 'index.ts');
  const future = new Date(Date.now() + 60_000);
  utimesSync(source, future, future);

  const { packages } = assertBuiltOutputs(root);
  const stale = findStaleOutputs(packages);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].name, '@nextrush/core');
  assert.equal(stale[0].output, output);
});

test('skips a package whose main entry is not a dist build', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' } });
  const dir = join(root, 'packages', 'conformance');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: '@nextrush/adapter-conformance', private: true, main: './src/index.ts' })
  );
  writeFileSync(join(dir, 'src', 'index.ts'), 'export const x = 1;\n');
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const result = assertBuiltOutputs(root);
  assert.deepEqual(result.packages.map((pkg) => pkg.name), ['@nextrush/core']);
});

function touchFuture(path) {
  const future = new Date(Date.now() + 60_000);
  utimesSync(path, future, future);
}

test('M9: editing a test file under src/ does not make the build stale', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const src = join(root, 'packages', 'core', 'src');
  mkdirSync(join(src, '__tests__'), { recursive: true });
  writeFileSync(join(src, '__tests__', 'core.test.ts'), 'export {};\n');
  writeFileSync(join(src, 'router.test.ts'), 'export {};\n');
  writeFileSync(join(src, 'router.spec.ts'), 'export {};\n');
  writeFileSync(join(src, 'NOTES.md'), 'notes\n');
  for (const file of ['__tests__/core.test.ts', 'router.test.ts', 'router.spec.ts', 'NOTES.md']) {
    touchFuture(join(src, file));
  }

  assert.deepEqual(findStaleOutputs(assertBuiltOutputs(root).packages), []);
});

test('M9: editing real source still makes the build stale even when a test file is also edited', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const src = join(root, 'packages', 'core', 'src');
  writeFileSync(join(src, 'router.test.ts'), 'export {};\n');
  touchFuture(join(src, 'router.test.ts'));
  touchFuture(join(src, 'index.ts'));

  const stale = findStaleOutputs(assertBuiltOutputs(root).packages);
  assert.equal(stale.length, 1);
  assert.match(stale[0].source, /index\.ts$/);
});

test('only restricts the check to the named packages and ignores staleness elsewhere', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' }, cli: { name: '@nextrush/dev' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  touchFuture(join(root, 'packages', 'cli', 'src', 'index.ts'));

  const scoped = assertBuiltOutputs(root, { only: ['@nextrush/core'] });
  assert.deepEqual(scoped.packages.map((pkg) => pkg.name), ['@nextrush/core']);
  assert.deepEqual(scoped.stale, []);

  const unscoped = assertBuiltOutputs(root);
  assert.deepEqual(unscoped.stale.map((pkg) => pkg.name), ['@nextrush/dev']);
});

test('only fails closed when it names a package that does not exist, instead of silently checking nothing', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  assert.throws(() => assertBuiltOutputs(root, { only: ['@nextrush/typo'] }), /@nextrush\/typo/);
});

test('workspaceClosure follows workspace dependencies transitively and ignores external ones', (t) => {
  const root = makeTree({ app: { name: '@nextrush/app' }, core: { name: '@nextrush/core' }, types: { name: '@nextrush/types' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (dir, extra) => {
    const file = join(root, 'packages', dir, 'package.json');
    const current = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...current, ...extra }));
  };
  write('app', { dependencies: { '@nextrush/core': 'workspace:*', fastify: '1.0.0' } });
  write('core', { peerDependencies: { '@nextrush/types': 'workspace:*' } });

  const closure = workspaceClosure(root, ['@nextrush/app']);
  assert.deepEqual([...closure].sort(), ['@nextrush/app', '@nextrush/core', '@nextrush/types']);
});

test('collectBuildFreshness records a clean check as publishable evidence', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' }, router: { name: '@nextrush/router' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const result = collectBuildFreshness(root);
  assert.deepEqual(
    { ...result, fingerprint: undefined },
    { checked: true, packageCount: 2, staleCount: 0, stale: [], fingerprint: undefined }
  );
  assert.match(result.fingerprint, /^[0-9a-f]{12}$/);
});

test('collectBuildFreshness names stale packages', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' }, router: { name: '@nextrush/router' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  touchFuture(join(root, 'packages', 'router', 'src', 'index.ts'));

  const record = collectBuildFreshness(root);
  assert.equal(record.checked, true);
  assert.equal(record.staleCount, 1);
  assert.deepEqual(record.stale, ['@nextrush/router']);
});

test('collectBuildFreshness records a missing build as unchecked, with the reason, instead of throwing', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core', output: false } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const record = collectBuildFreshness(root);
  assert.equal(record.checked, false);
  assert.match(record.error, /Built output missing/);
});

test('collectBuildFreshness scopes to the closure of the entry package', (t) => {
  const root = makeTree({ app: { name: '@nextrush/app' }, core: { name: '@nextrush/core' }, cli: { name: '@nextrush/dev' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = join(root, 'packages', 'app', 'package.json');
  writeFileSync(manifest, JSON.stringify({ name: '@nextrush/app', main: './dist/index.js', dependencies: { '@nextrush/core': 'workspace:*' } }));
  touchFuture(join(root, 'packages', 'cli', 'src', 'index.ts'));

  const record = collectBuildFreshness(root, { entries: ['@nextrush/app'] });
  assert.equal(record.packageCount, 2);
  assert.equal(record.staleCount, 0);
});

test('workspaceClosure drops workspace names that are not built packages instead of letting them poison the check', (t) => {
  const root = makeTree({ app: { name: '@nextrush/app' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  assert.deepEqual([...workspaceClosure(root, ['@nextrush/app', '@nextrush/not-built'])], ['@nextrush/app']);
});

test('workspaceDependencyNames lists only workspace: dependencies from every dependency field', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-manifest-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = join(dir, 'package.json');
  writeFileSync(
    manifest,
    JSON.stringify({
      dependencies: { '@nextrush/core': 'workspace:*', fastify: '5.0.0' },
      devDependencies: { '@nextrush/router': 'workspace:^', zod: 'catalog:tooling' },
    })
  );

  assert.deepEqual(workspaceDependencyNames(manifest).sort(), ['@nextrush/core', '@nextrush/router']);
});

test('FA11: freshness carries a fingerprint of the built output, so a rebuilt package changes it', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' }, router: { name: '@nextrush/router' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const first = collectBuildFreshness(root);
  assert.match(first.fingerprint, /^[0-9a-f]{12}$/);
  assert.equal(collectBuildFreshness(root).fingerprint, first.fingerprint);

  writeFileSync(join(root, 'packages', 'core', 'dist', 'index.js'), 'export const x = 2;\n');
  assert.notEqual(collectBuildFreshness(root).fingerprint, first.fingerprint);
});

test('FA11: the fingerprint ignores file timestamps and covers only the requested closure', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core' }, router: { name: '@nextrush/router' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const before = collectBuildFreshness(root);
  const future = new Date(Date.now() + 60_000);
  utimesSync(join(root, 'packages', 'core', 'dist', 'index.js'), future, future);
  assert.equal(collectBuildFreshness(root).fingerprint, before.fingerprint);

  const coreOnly = collectBuildFreshness(root, { entries: ['@nextrush/core'] });
  writeFileSync(join(root, 'packages', 'router', 'dist', 'index.js'), 'export const x = 9;\n');
  assert.equal(collectBuildFreshness(root, { entries: ['@nextrush/core'] }).fingerprint, coreOnly.fingerprint);
});

test('FA11: an unverifiable build has no fingerprint instead of an invented one', (t) => {
  const root = makeTree({ core: { name: '@nextrush/core', output: false } });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const result = collectBuildFreshness(root);
  assert.equal(result.checked, false);
  assert.equal(result.fingerprint, null);
});
