import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkFixedGroupConsistency,
  checkIgnoreVsDependencyGraph,
  checkNeverPublishedVersionSanity,
  checkStalePreJson,
  classifyNpmViewError,
  discoverWorkspacePackages,
} from '../verify-release-state.ts';

function withTempWorkspace(fn: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'nr-release-state-'));
  return fn(root).finally(() => rmSync(root, { recursive: true, force: true }));
}

function writePkg(root: string, rel: string, pkg: Record<string, unknown>): void {
  const abs = join(root, rel, 'package.json');
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, JSON.stringify(pkg, null, 2));
}

describe('discoverWorkspacePackages', () => {
  it('discovers publishable packages under packages/interop including @nextrush/express-bridge', async () => {
    const livePackages = await discoverWorkspacePackages();
    const names = livePackages.map((p) => p.manifest.name);
    expect(names).toContain('@nextrush/express-bridge');
  });

  it('classifies deploy-verification fixtures explicitly as private fixtures outside publishable discovery', async () => {
    await withTempWorkspace(async (root) => {
      writePkg(root, 'packages/interop/express-bridge', {
        name: '@nextrush/express-bridge',
        version: '0.1.2',
      });
      writePkg(root, 'packages/adapters/conformance/deploy-verification/cloudflare-app', {
        name: '@nextrush/fixture-cloudflare',
        version: '0.0.0',
        private: true,
      });

      const found = await discoverWorkspacePackages(root);
      const names = found.map((p) => p.manifest.name);
      expect(names).toContain('@nextrush/express-bridge');
      expect(names).not.toContain('@nextrush/fixture-cloudflare');
    });
  });

  it('fails closed when a deploy-verification fixture is not private', async () => {
    await withTempWorkspace(async (root) => {
      writePkg(root, 'packages/adapters/conformance/deploy-verification/cloudflare-app', {
        name: '@nextrush/fixture-cloudflare',
        version: '0.0.0',
      });

      await expect(discoverWorkspacePackages(root)).rejects.toThrow('must declare "private": true');
    });
  });
});

describe('classifyNpmViewError', () => {
  it('classifies E404 / registry-missing output as not-found', () => {
    expect(
      classifyNpmViewError({
        stderr: "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@nextrush%2fnew-pkg",
      }),
    ).toEqual({ status: 'not-found' });

    expect(
      classifyNpmViewError({
        stderr: "'@nextrush/new-pkg@latest' is not in this registry.",
      }),
    ).toEqual({ status: 'not-found' });
  });

  it('classifies timeout, DNS, and transient network errors as indeterminate (never not-found)', () => {
    const timedOut = classifyNpmViewError({ killed: true, message: 'Command timed out' });
    expect(timedOut.status).toBe('indeterminate');
    if (timedOut.status === 'indeterminate') {
      expect(timedOut.reason).toContain('timed out');
    }

    const offline = classifyNpmViewError({
      code: 'ENOTFOUND',
      stderr: 'npm error code ENOTFOUND\nnpm error syscall getaddrinfo',
    });
    expect(offline.status).toBe('indeterminate');

    const empty = classifyNpmViewError(new Error('ETIMEDOUT'));
    expect(empty.status).toBe('indeterminate');
  });
});

describe('release-state validation helpers', () => {
  it('reports workspace packages with mismatched versions in a fixed group', async () => {
    const packages: Parameters<typeof checkFixedGroupConsistency>[0] = [
      { manifest: { name: '@nextrush/a', version: '1.0.0' }, manifestPath: '/repo/a/package.json' },
      { manifest: { name: '@nextrush/b', version: '1.1.0' }, manifestPath: '/repo/b/package.json' },
    ];

    await expect(
      checkFixedGroupConsistency(packages, { fixed: [['@nextrush/a', '@nextrush/b']] })
    ).resolves.toEqual([expect.stringContaining('Fixed group is out of sync')]);
  });

  it('reports an inflated first release when npm confirms the package was never published', async () => {
    const packages: Parameters<typeof checkNeverPublishedVersionSanity>[0] = [
      { manifest: { name: '@nextrush/new-package', version: '2.0.0' }, manifestPath: '/repo/new/package.json' },
    ];

    await expect(
      checkNeverPublishedVersionSanity(packages, async () => ({ status: 'not-found' }))
    ).resolves.toEqual([expect.stringContaining('has never been published')]);
  });

  it('reports a publishable package that depends on an ignored package', async () => {
    const packages: Parameters<typeof checkIgnoreVsDependencyGraph>[0] = [
      {
        manifest: {
          name: '@nextrush/consumer',
          version: '1.0.0',
          dependencies: { '@nextrush/ignored': 'workspace:*' },
        },
        manifestPath: '/repo/consumer/package.json',
      },
      { manifest: { name: '@nextrush/ignored', version: '1.0.0' }, manifestPath: '/repo/ignored/package.json' },
    ];

    await expect(
      checkIgnoreVsDependencyGraph(packages, { ignore: ['@nextrush/ignored'] })
    ).resolves.toEqual([expect.stringContaining('depends on "@nextrush/ignored"')]);
  });

  it('reports a stale pre.json version snapshot', async () => {
    await withTempWorkspace(async (root) => {
      const preJsonDir = join(root, '.changeset');
      mkdirSync(preJsonDir, { recursive: true });
      writeFileSync(
        join(preJsonDir, 'pre.json'),
        JSON.stringify({ initialVersions: { '@nextrush/pkg': '1.0.0' } })
      );
      const packages: Parameters<typeof checkStalePreJson>[0] = [
        { manifest: { name: '@nextrush/pkg', version: '1.1.0' }, manifestPath: join(root, 'pkg/package.json') },
      ];

      await expect(checkStalePreJson(packages, root)).resolves.toEqual([
        expect.stringContaining('pre.json already exists'),
      ]);
    });
  });
});
