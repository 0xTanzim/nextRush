import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { drivers } from '../drivers';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('README driver count matches the built-in conformance registry', () => {
  it('names every registered driver and does not undercount the registry', () => {
    const readme = readFileSync(join(packageRoot, 'README.md'), 'utf8');
    expect(drivers.map((driver) => driver.name).sort()).toEqual(
      ['bun', 'deno', 'edge', 'nextjs', 'node', 'serverless'].sort(),
    );
    expect(readme).toMatch(/six built-in drivers|all six drivers/);
    const aliases: Record<string, readonly string[]> = {
      nextjs: ['nextjs', 'next.js'],
    };
    for (const driver of drivers) {
      const names = aliases[driver.name] ?? [driver.name];
      expect(names.some((name) => readme.toLowerCase().includes(name))).toBe(true);
    }
  });

  it('keeps website handlerTimeout504 claims aligned with all six drivers', () => {
    const repoRoot = join(packageRoot, '..', '..', '..');
    const reliability = readFileSync(
      join(repoRoot, 'apps/website/content/docs/production/reliability.mdx'),
      'utf8',
    );
    const adapters = readFileSync(
      join(repoRoot, 'apps/website/content/docs/architecture/adapters.mdx'),
      'utf8',
    );
    expect(reliability).not.toMatch(/Node, Bun, Deno, and Edge all set `handlerTimeout504: true`/);
    expect(reliability.toLowerCase()).toContain('serverless');
    expect(reliability.toLowerCase()).toMatch(/next\.js|nextjs/);
    expect(adapters.toLowerCase()).toContain('all six drivers');
    expect(adapters).toContain('<DocHeroPill>Next.js</DocHeroPill>');
  });

  it('keeps website and README capability-flag tables aligned with ConformanceDriver', () => {
    const repoRoot = join(packageRoot, '..', '..', '..');
    const readme = readFileSync(join(packageRoot, 'README.md'), 'utf8');
    const adapters = readFileSync(
      join(repoRoot, 'apps/website/content/docs/architecture/adapters.mdx'),
      'utf8',
    );
    const requiredFlags = [
      'handlerTimeout504',
      'teardownOnShutdown',
      'rawRequestTarget',
      'honorsCloudflareIp',
      'supportsQuery',
      'honorsPostHandlerHeaderWrite',
      'platformEnforcedBodyLimit',
      'platformCountsAsProxyHop',
      'transportAbortFiresSignal',
    ] as const;
    expect(adapters).not.toMatch(/four documented divergence/i);
    for (const flag of requiredFlags) {
      expect(adapters, flag).toContain(flag);
      expect(readme, flag).toContain(flag);
    }
  });
});
