import { describe, expect, it } from 'vitest';
import { detectInstallCommand, describeMissingPeerError } from '../peer-guard.js';
import { describeMissingAxPeerError } from '../ax-peer-guard.js';

describe('detectInstallCommand & peer-guard', () => {
  it('detects bun, yarn, npm, and pnpm from environment, preferring npm_config_user_agent', () => {
    expect(detectInstallCommand({ versions: { bun: '1.5.0' }, env: {} })).toBe('bun add');
    expect(detectInstallCommand({ versions: { bun: '1.5.0' }, env: { npm_config_user_agent: 'pnpm/12.30.1' } })).toBe('pnpm add');
    expect(detectInstallCommand({ versions: { bun: '1.5.0' }, env: { npm_config_user_agent: 'npm/11.0.0' } })).toBe('npm install');
    expect(detectInstallCommand({ versions: { bun: '1.5.0' }, env: { npm_config_user_agent: 'bun/1.5.0' } })).toBe('bun add');
    expect(detectInstallCommand({ versions: {}, env: { npm_config_user_agent: 'yarn/4.0.0' } })).toBe('yarn add');
    expect(detectInstallCommand({ versions: {}, env: { npm_config_user_agent: 'npm/11.0.0' } })).toBe('npm install');
    expect(detectInstallCommand({ versions: {}, env: { npm_config_user_agent: 'pnpm/12.30.1' } })).toBe('pnpm add');
    expect(detectInstallCommand({ versions: {}, env: {} })).toBe('pnpm add');
  });

  it('includes [AX_PEER_MISSING] and uses runtime-aware install command', () => {
    const err = new Error("Cannot find module '@nextrush/ax'");
    const msg = describeMissingAxPeerError(err);
    expect(msg).not.toBeNull();
    expect(msg).toContain('[AX_PEER_MISSING]');
    expect(msg).toContain('@nextrush/ax');

    const peerMsg = describeMissingPeerError(
      new Error("Cannot find module '@nextrush/cls'"),
      /Cannot find (?:module|package) '@nextrush\/cls'/,
      'nextrush/cls',
      ['@nextrush/cls']
    );
    expect(peerMsg).not.toBeNull();
    expect(peerMsg).toContain('@nextrush/cls');
  });
});
