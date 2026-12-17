import { describe, expect, it } from 'vitest';

describe('nextrush/ax resolution guard', () => {
  it('names the missing package and the exact install command when the peer resolution fails', async () => {
    const { describeMissingAxPeerError } = await import('../ax-peer-guard.js');

    const message = describeMissingAxPeerError(new Error("Cannot find module '@nextrush/ax'"));

    expect(message).toContain('@nextrush/ax');
    expect(message).toMatch(/pnpm add @nextrush\/ax/);
  });

  it('passes through an unrelated error unchanged (only guards the specific missing-peer case)', async () => {
    const { describeMissingAxPeerError } = await import('../ax-peer-guard.js');
    const unrelated = new Error('a totally unrelated failure');

    expect(describeMissingAxPeerError(unrelated)).toBeNull();
  });
});
