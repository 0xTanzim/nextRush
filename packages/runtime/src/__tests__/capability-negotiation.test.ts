import { describe, expect, it } from 'vitest';
import { capabilitiesFor } from '../detection.js';

describe('unknown-runtime probing (2.4)', () => {
  it('probes Web-platform globals rather than reporting all-false', () => {
    const caps = capabilitiesFor('unknown');
    expect(caps.fetch).toBe(true);
    expect(caps.webStreams).toBe(true);
    expect(caps.cryptoSubtle).toBe(true);
    expect(caps.nodeStreams).toBe(false);
    expect(caps.fileSystem).toBe(false);
  });
});

describe('transport capability flags are present (secureServing, http2)', () => {
  it('exposes secureServing and http2 on every known runtime', () => {
    const expected = {
      node: [true, true],
      bun: [true, false],
      deno: [true, true],
      'deno-deploy': [false, false],
      'cloudflare-workers': [false, false],
      'vercel-edge': [false, false],
      edge: [false, false],
      unknown: [false, false],
    } as const;
    for (const [rt, [secureServing, http2]] of Object.entries(expected)) {
      const caps = capabilitiesFor(rt as keyof typeof expected);
      expect(caps.secureServing).toBe(secureServing);
      expect(caps.http2).toBe(http2);
    }
  });

  it('reports http2 false for edge/serverless runtimes (platform terminates TLS)', () => {
    const edgeCaps = capabilitiesFor('cloudflare-workers');
    expect(edgeCaps.http2).toBe(false);
    expect(edgeCaps.secureServing).toBe(false);

    const nodeCaps = capabilitiesFor('node');
    expect(nodeCaps.secureServing).toBe(true);
    expect(nodeCaps.http2).toBe(true);
  });
});

describe('capability data supports degrade-vs-refuse decisions (2.5)', () => {
  it('reports filesystem absence on edge so fs-dependent code can refuse', () => {
    expect(capabilitiesFor('cloudflare-workers').fileSystem).toBe(false);
    expect(capabilitiesFor('vercel-edge').fileSystem).toBe(false);
    expect(capabilitiesFor('deno-deploy').fileSystem).toBe(false);
  });

  it('reports web streams present everywhere so streaming can be used or degraded consistently', () => {
    for (const rt of ['node', 'bun', 'deno', 'cloudflare-workers', 'edge'] as const) {
      expect(capabilitiesFor(rt).webStreams).toBe(true);
    }
  });

  it('reports node streams only where present, so code degrades to web streams elsewhere', () => {
    expect(capabilitiesFor('node').nodeStreams).toBe(true);
    expect(capabilitiesFor('bun').nodeStreams).toBe(true);
    expect(capabilitiesFor('deno').nodeStreams).toBe(false);
    expect(capabilitiesFor('edge').nodeStreams).toBe(false);
  });

  it('exposes telemetry and profiler capability flags per runtime', () => {
    const node = capabilitiesFor('node');
    expect(node.sharedArrayBuffer).toBe(true);
    expect(node.diagnosticsChannel).toBe(true);
    expect(node.eventLoopDelay).toBe(true);
    expect(node.v8Profiler).toBe(true);
    expect(node.jscProfiler).toBe(false);
    expect(node.denoMemory).toBe(false);
    expect(node.nativeOtelEnv).toBe(false);
    expect(node.highResMonotonicClock).toBe(true);

    const bun = capabilitiesFor('bun');
    expect(bun.jscProfiler).toBe(true);
    expect(bun.v8Profiler).toBe(false);
    expect(bun.highResMonotonicClock).toBe(true);

    const deno = capabilitiesFor('deno');
    expect(deno.denoMemory).toBe(true);
    expect(deno.nativeOtelEnv).toBe(true);
    expect(deno.v8Profiler).toBe(true);

    const cf = capabilitiesFor('cloudflare-workers');
    expect(cf.sharedArrayBuffer).toBe(false);
    expect(cf.highResMonotonicClock).toBe(false);
    expect(cf.v8Profiler).toBe(false);
    expect(cf.nativeOtelEnv).toBe(false);
  });
});
