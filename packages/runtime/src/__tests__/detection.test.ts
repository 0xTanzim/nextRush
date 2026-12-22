import { beforeEach, describe, expect, it } from 'vitest';
import {
  capabilitiesFor,
  detectEdgeRuntime,
  detectRuntime,
  getRuntime,
  getRuntimeCapabilities,
  getRuntimeInfo,
  getRuntimeVersion,
  isBun,
  isDeno,
  isEdge,
  isNode,
  isRuntime,
  resetRuntimeCache,
} from '../detection.js';

describe('Runtime Detection', () => {
  beforeEach(() => {
    resetRuntimeCache();
  });

  describe('detectRuntime', () => {
    it('should detect Node.js runtime', () => {
      const runtime = detectRuntime();
      expect(runtime).toBe('node');
    });

    it('should return consistent results', () => {
      const result1 = detectRuntime();
      const result2 = detectRuntime();
      expect(result1).toBe(result2);
    });
  });

  describe('getRuntime', () => {
    it('should cache runtime detection result', () => {
      const result1 = getRuntime();
      const result2 = getRuntime();
      expect(result1).toBe(result2);
    });

    it('should return node in test environment', () => {
      expect(getRuntime()).toBe('node');
    });
  });

  describe('getRuntimeVersion', () => {
    it('should return Node.js version string', () => {
      expect(getRuntimeVersion()).toBe(process.versions.node);
    });
  });

  describe('getRuntimeCapabilities', () => {
    it('should return capabilities object', () => {
      const caps = getRuntimeCapabilities();

      expect(caps).toEqual(capabilitiesFor('node'));
      expect(caps.nodeStreams).toBe(true);
      expect(caps.webStreams).toBe(true);
      expect(caps.fileSystem).toBe(true);
      expect(caps.webSocket).toBe(true);
      expect(caps.fetch).toBe(true);
      expect(caps.cryptoSubtle).toBe(true);
      expect('workers' in caps).toBe(false);
      expect('sharedArrayBuffer' in caps).toBe(false);
      expect(caps.secureServing).toBe(true);
      expect(caps.http2).toBe(true);
      expect(caps.rawRequestTarget).toBe(true);
    });

    it('should return Node.js capabilities in test environment', () => {
      const caps = getRuntimeCapabilities();

      expect(caps.nodeStreams).toBe(true);
      expect(caps.webStreams).toBe(true);
      expect(caps.fileSystem).toBe(true);
      expect(caps.fetch).toBe(true);
    });
  });

  describe('getRuntimeInfo', () => {
    it('should return complete runtime information', () => {
      expect(getRuntimeInfo()).toEqual({
        runtime: 'node',
        version: process.versions.node,
        capabilities: capabilitiesFor('node'),
      });
    });

    it('should have consistent structure', () => {
      const info = getRuntimeInfo();

      expect(Object.keys(info).sort()).toEqual(['capabilities', 'runtime', 'version']);
    });
  });

  describe('isRuntime', () => {
    it('should return true for current runtime', () => {
      expect(isRuntime('node')).toBe(true);
    });

    it('should return false for other runtimes', () => {
      expect(isRuntime('bun')).toBe(false);
      expect(isRuntime('deno')).toBe(false);
      expect(isRuntime('edge')).toBe(false);
    });
  });

  describe('Runtime helper functions', () => {
    it('isNode should return true in test environment', () => {
      expect(isNode()).toBe(true);
    });

    it('isBun should return false in Node.js', () => {
      expect(isBun()).toBe(false);
    });

    it('isDeno should return false in Node.js', () => {
      expect(isDeno()).toBe(false);
    });

    it('isEdge should return false in Node.js', () => {
      expect(isEdge()).toBe(false);
    });
  });

});

describe('Runtime Detection Edge Cases', () => {
  beforeEach(() => {
    resetRuntimeCache();
  });

  it('should handle multiple capability checks', () => {
    const caps1 = getRuntimeCapabilities();
    const caps2 = getRuntimeCapabilities();

    expect(caps1.nodeStreams).toBe(caps2.nodeStreams);
    expect(caps1.webStreams).toBe(caps2.webStreams);
  });

  it('detectEdgeRuntime defaults to generic edge with all platform flags off in a plain env', () => {
    const info = detectEdgeRuntime();
    expect(info.runtime).toBe('edge');
    expect(info.isCloudflare).toBe(false);
    expect(info.isVercel).toBe(false);
    expect(info.isNetlify).toBe(false);
    expect(info.isGenericEdge).toBe(true);
  });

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

describe('Vercel Edge Detection Order', () => {
  beforeEach(() => {
    resetRuntimeCache();
  });

  it('should detect Node.js even when VERCEL_REGION is set', () => {
    const originalRegion = process.env['VERCEL_REGION'];
    process.env['VERCEL_REGION'] = 'iad1';

    try {
      const runtime = detectRuntime();
      expect(runtime).toBe('node');
    } finally {
      if (originalRegion === undefined) {
        delete process.env['VERCEL_REGION'];
      } else {
        process.env['VERCEL_REGION'] = originalRegion;
      }
    }
  });
});
