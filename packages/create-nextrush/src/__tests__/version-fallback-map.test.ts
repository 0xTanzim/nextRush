import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('offline fallback map (task 2.3)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(() => Promise.reject(new Error('network unreachable'))) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.resetModules();
  });

  it('falls back to a PER-PACKAGE map — @nextrush/dev fallback differs from nextrush fallback', async () => {
    const { resolveVersions } = await import('../npm-version.js');

    const { versions } = await resolveVersions(['nextrush', '@nextrush/dev', '@nextrush/adapter-deno']);

    const nextrushFallback = versions.get('nextrush');
    const devFallback = versions.get('@nextrush/dev');
    const denoAdapterFallback = versions.get('@nextrush/adapter-deno');

    expect(nextrushFallback).toBe('^5.0.0-beta.3');
    expect(devFallback).toBe('^2.0.0-beta.3');
    expect(denoAdapterFallback).toBe('^2.0.0-beta.0');

    expect(devFallback).not.toBe(nextrushFallback);
    expect(denoAdapterFallback).not.toBe(nextrushFallback);
    expect(nextrushFallback).not.toBe('^5.0.0');
    expect(devFallback).not.toBe('^5.0.0');
  });

  it('every fallback entry is itself a resolvable-shaped semver range', async () => {
    const { resolveVersions } = await import('../npm-version.js');

    const { versions } = await resolveVersions(['nextrush', '@nextrush/dev', '@nextrush/rate-limit']);

    for (const [pkgName, range] of versions) {
      expect(range, `${pkgName} fallback range "${range}" is not a valid semver range`).toMatch(
        /^\^\d+\.\d+\.\d+/
      );
    }
  });
});
