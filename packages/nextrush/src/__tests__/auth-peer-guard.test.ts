import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('nextrush/auth optional peer guard', () => {
  it('declares @nextrush/auth as an optional peer dependency and exports ./auth', async () => {
    const pkgJsonUrl = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(await readFile(pkgJsonUrl, 'utf8')) as {
      exports?: Record<string, unknown>;
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
      sideEffects?: string[];
    };

    expect(pkg.dependencies?.['@nextrush/auth']).toBeUndefined();
    expect(pkg.peerDependencies?.['@nextrush/auth']).toBe('workspace:^');
    expect(pkg.peerDependenciesMeta?.['@nextrush/auth']?.optional).toBe(true);
    expect(pkg.exports?.['./auth']).toEqual({
      'nextrush-source': './src/auth.ts',
      types: './dist/auth.d.ts',
      import: './dist/auth.js',
    });
    expect(pkg.sideEffects).toContain('./dist/auth.js');
  });

  it('emits runtime-aware install commands across pnpm, bun, yarn, and npm user agents', async () => {
    const { describeMissingAuthPeerError } = await import('../auth-peer-guard.js');
    const missing = new Error("Cannot find package '@nextrush/auth'");

    expect(
      describeMissingAuthPeerError(missing, { env: { npm_config_user_agent: 'pnpm/12.30.1' } })
    ).toContain('pnpm add @nextrush/auth');
    expect(
      describeMissingAuthPeerError(missing, { env: { npm_config_user_agent: 'bun/1.5.0' } })
    ).toContain('bun add @nextrush/auth');
    expect(
      describeMissingAuthPeerError(missing, { env: { npm_config_user_agent: 'yarn/4.5.0' } })
    ).toContain('yarn add @nextrush/auth');
    expect(
      describeMissingAuthPeerError(missing, { env: { npm_config_user_agent: 'npm/11.0.0' } })
    ).toContain('npm install @nextrush/auth');

    expect(describeMissingAuthPeerError(new Error('unrelated boom'))).toBeNull();
  });

  it('throws a NextRushError with code AUTH_PEER_MISSING when nextrush/auth cannot resolve @nextrush/auth', () => {
    const authEntryUrl = new URL('../../dist/auth.js', import.meta.url).href;
    const probe = `
      import { registerHooks } from 'node:module';
      import { NextRushError } from '@nextrush/errors';
      registerHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === '@nextrush/auth') {
            throw new Error("Cannot find package '@nextrush/auth'");
          }
          return nextResolve(specifier, context);
        },
      });
      try {
        await import(${JSON.stringify(authEntryUrl)});
        console.log(JSON.stringify({ threw: false }));
      } catch (err) {
        console.log(JSON.stringify({
          threw: true,
          isNextRushError: err instanceof NextRushError,
          code: err?.code,
          status: err?.status,
          message: err?.message,
          fix: err?.fix,
        }));
      }
    `;
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env: { ...process.env, npm_config_user_agent: 'bun/1.5.0' },
      encoding: 'utf8',
    });
    const parsed = JSON.parse(output.trim()) as {
      threw: boolean;
      isNextRushError: boolean;
      code: string;
      status: number;
      message: string;
      fix: string;
    };
    expect(parsed.threw).toBe(true);
    expect(parsed.isNextRushError).toBe(true);
    expect(parsed.code).toBe('AUTH_PEER_MISSING');
    expect(parsed.status).toBe(500);
    expect(parsed.message).toContain('@nextrush/auth');
    expect(parsed.message).toContain('bun add @nextrush/auth');
    expect(parsed.fix).toContain('bun add @nextrush/auth');
  });

  it('re-exports every runtime symbol exported by @nextrush/auth', async () => {
    const authPkg = await import('@nextrush/auth');
    const nextrushAuth = await import('../auth.js');
    expect(Object.keys(nextrushAuth).sort()).toEqual(Object.keys(authPkg).sort());
  });
});
