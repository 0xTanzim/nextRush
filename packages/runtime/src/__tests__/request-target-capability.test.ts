import { describe, expect, it } from 'vitest';
import { capabilitiesFor, getRuntimeCapabilities } from '../detection';
import { BunProfile, DenoProfile, EdgeProfile, NodeProfile } from '../profiles';
import type { Runtime } from '@nextrush/types';

const ALL_RUNTIMES = [
  'node',
  'bun',
  'deno',
  'deno-deploy',
  'cloudflare-workers',
  'vercel-edge',
  'edge',
  'unknown',
] as const satisfies readonly Runtime[];

describe('rawRequestTarget — the platform preserves the target, or it does not', () => {
  it.each([
    ['node', true],
    ['deno', true],
    ['bun', false],
    ['deno-deploy', false],
    ['cloudflare-workers', false],
    ['vercel-edge', false],
    ['edge', false],
  ] as const)('%s reports %s', (runtime, expected) => {
    expect(capabilitiesFor(runtime).rawRequestTarget).toBe(expected);
  });

  it('reports false for an unrecognised runtime, where it cannot be probed', () => {
    expect(capabilitiesFor('unknown').rawRequestTarget).toBe(false);
  });

  it.each(ALL_RUNTIMES)('%s answers the field as a boolean, never undefined', (runtime) => {
    expect(typeof capabilitiesFor(runtime).rawRequestTarget).toBe('boolean');
  });

  it('is reported by the running runtime (node here) and by the named profiles', () => {
    expect(getRuntimeCapabilities().rawRequestTarget).toBe(true);
    expect(NodeProfile.capabilities.rawRequestTarget).toBe(true);
    expect(DenoProfile.capabilities.rawRequestTarget).toBe(true);
    expect(BunProfile.capabilities.rawRequestTarget).toBe(false);
    expect(EdgeProfile.capabilities.rawRequestTarget).toBe(false);
  });
});
