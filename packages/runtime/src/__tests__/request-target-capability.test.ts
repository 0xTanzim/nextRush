import { describe, expect, it } from 'vitest';
import { capabilitiesFor } from '../detection';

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
});
