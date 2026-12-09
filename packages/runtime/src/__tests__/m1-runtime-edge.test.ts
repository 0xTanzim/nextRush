import { describe, expect, it } from 'vitest';
import { detectRuntime } from '../detection';

describe('M1 Adversarial: Runtime Detection under Edge Compatibility Layers', () => {
  it('classifies Cloudflare Workers before Node even when nodejs_compat populates process.versions.node', () => {
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: 'Cloudflare-Workers' },
      configurable: true,
    });
    try {
      expect(detectRuntime()).toBe('cloudflare-workers');
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: origNav, configurable: true });
    }
  });

  it('classifies Vercel Edge before Node even when VERCEL_REGION and process.versions.node both exist', () => {
    const prevRegion = process.env.VERCEL_REGION;
    const prevEdgeRuntime = (globalThis as Record<string, unknown>).EdgeRuntime;
    process.env.VERCEL_REGION = 'iad1';
    (globalThis as Record<string, unknown>).EdgeRuntime = 'vercel';
    try {
      expect(detectRuntime()).toBe('vercel-edge');
    } finally {
      if (prevRegion === undefined) delete process.env.VERCEL_REGION;
      else process.env.VERCEL_REGION = prevRegion;
      if (prevEdgeRuntime === undefined) delete (globalThis as Record<string, unknown>).EdgeRuntime;
      else (globalThis as Record<string, unknown>).EdgeRuntime = prevEdgeRuntime;
    }
  });
});
