import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAxArgs } from '../ax-args.js';
import { guardLockfile } from '../ax-gate.js';
import { resolveDefaultEntry } from '../ax-target.js';
import { findLockfile, scanProject } from '../../project/scan-project.js';

describe('Wave 8.5 AX CLI & monorepo DX regressions', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nr-w85-dev-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('recognizes HTTP QUERY method in parseAxArgs for explain and request', () => {
    const parsed = parseAxArgs(['QUERY', '/api/v1/search', 'src/index.ts']);
    expect('code' in parsed).toBe(false);
    if ('code' in parsed) return;
    expect(parsed.method).toBe('QUERY');
    expect(parsed.path).toBe('/api/v1/search');
    expect(parsed.entry).toBe('src/index.ts');
  });

  it('does not treat URL paths ending in .js/.ts as the entry file', () => {
    const reqArgs = parseAxArgs(['/files/app.js', 'src/index.ts']);
    expect('code' in reqArgs).toBe(false);
    if ('code' in reqArgs) return;
    expect(reqArgs.path).toBe('/files/app.js');
    expect(reqArgs.entry).toBe('src/index.ts');

    const expArgs = parseAxArgs(['GET', '/assets/bundle.ts']);
    expect('code' in expArgs).toBe(false);
    if ('code' in expArgs) return;
    expect(expArgs.method).toBe('GET');
    expect(expArgs.path).toBe('/assets/bundle.ts');
    expect(expArgs.entry).toBeUndefined();
  });

  it('parses filter options (--prefix, --max-routes, --include, --category, --state)', () => {
    const parsed = parseAxArgs([
      'src/app.ts',
      '--prefix',
      '/api/v1',
      '--max-routes',
      '25',
      '--include',
      'routes,di',
      '--category',
      'security',
      '--state',
      'declared',
    ]);
    expect('code' in parsed).toBe(false);
    if ('code' in parsed) return;
    expect(parsed.prefix).toBe('/api/v1');
    expect(parsed.maxRoutes).toBe(25);
    expect(parsed.include).toEqual(['routes', 'di']);
    expect(parsed.category).toBe('security');
    expect(parsed.state).toBe('declared');
  });

  it('prefers src/app.ts over src/index.ts in resolveDefaultEntry when src/app.ts exists', () => {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src/index.ts'), 'await serve(app);\n');
    expect(resolveDefaultEntry(root)).toBe('src/index.ts');

    writeFileSync(join(root, 'src/app.ts'), 'export const app = {};\n');
    expect(resolveDefaultEntry(root)).toBe('src/app.ts');
  });

  it('walks up to monorepo workspace root for lockfile discovery and git guardLockfile', () => {
    const subApp = join(root, 'apps', 'api');
    mkdirSync(subApp, { recursive: true });
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    writeFileSync(
      join(subApp, 'package.json'),
      JSON.stringify({ name: 'api', type: 'module', engines: { node: '>=24.0.0' } }),
    );
    mkdirSync(join(subApp, 'src'), { recursive: true });
    writeFileSync(join(subApp, 'src/app.ts'), 'export const app = {};\n');

    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'test@nextrush.dev'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: root });

    const found = findLockfile(subApp);
    expect(found).toMatchObject({ file: 'pnpm-lock.yaml', manager: 'pnpm', dir: root });

    const guard = guardLockfile(subApp, 'HEAD');
    expect('code' in guard).toBe(false);

    const project = scanProject(subApp, { runtimeNodeVersion: '24.1.0' });
    expect(project.packageManager).toBe('pnpm');
    expect(project.entrypoints).toContain('src/app.ts');
  });
});
