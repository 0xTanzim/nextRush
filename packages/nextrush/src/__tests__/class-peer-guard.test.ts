import { describe, expect, it } from 'vitest';

describe('nextrush/class resolution guard', () => {
  it('names the missing package and the exact install command when the peer resolution fails', async () => {
    const { describeMissingClassPeerError } = await import('../class-peer-guard.js');

    const message = describeMissingClassPeerError(new Error("Cannot find module '@nextrush/class'"));

    expect(message).toContain('@nextrush/class');
    expect(message).toContain('@nextrush/di');
    expect(message).toMatch(/pnpm add @nextrush\/class @nextrush\/di/);
  });

  it('passes through an unrelated error unchanged (only guards the specific missing-peer case)', async () => {
    const { describeMissingClassPeerError } = await import('../class-peer-guard.js');
    const unrelated = new Error('a totally unrelated failure');

    expect(describeMissingClassPeerError(unrelated)).toBeNull();
  });
});
