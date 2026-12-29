import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('functional install footprint (manifest-level)', () => {
  it('does not declare @nextrush/class, @nextrush/di, @nextrush/ax, @nextrush/adapter-nextjs, or reflect-metadata as hard dependencies', async () => {
    const pkgJsonUrl = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(await readFile(pkgJsonUrl, 'utf8')) as {
      dependencies?: Record<string, string>;
    };

    expect(pkg.dependencies?.['@nextrush/class']).toBeUndefined();
    expect(pkg.dependencies?.['@nextrush/cls']).toBeUndefined();
    expect(pkg.dependencies?.['@nextrush/di']).toBeUndefined();
    expect(pkg.dependencies?.['@nextrush/ax']).toBeUndefined();
    expect(pkg.dependencies?.['@nextrush/adapter-nextjs']).toBeUndefined();
    expect(pkg.dependencies?.['reflect-metadata']).toBeUndefined();
  });

  it('declares @nextrush/class, @nextrush/di, @nextrush/ax, and @nextrush/adapter-nextjs as OPTIONAL peer dependencies', async () => {
    const pkgJsonUrl = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(await readFile(pkgJsonUrl, 'utf8')) as {
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };

    for (const name of [
      '@nextrush/class',
      '@nextrush/cls',
      '@nextrush/di',
      '@nextrush/ax',
      '@nextrush/adapter-nextjs',
    ]) {
      expect(pkg.peerDependencies?.[name]).toBe('workspace:^');
      expect(pkg.peerDependenciesMeta?.[name]?.optional).toBe(true);
    }
    expect(pkg.peerDependencies?.['reflect-metadata']).toBeUndefined();
  });

  it('the functional (.) entry still resolves and works with the class peers absent', async () => {
    const mod = await import('../index.js');
    const serveMod = await import('../serve.js');
    expect(typeof mod.createApp).toBe('function');
    expect('listen' in mod).toBe(false);
    expect(typeof serveMod.listen).toBe('function');
  });
});
