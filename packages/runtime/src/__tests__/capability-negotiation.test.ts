import { describe, expect, it } from 'vitest';
import { capabilitiesFor } from '../detection.js';

describe('unknown-runtime probing (2.4)', () => {
  it('probes Web-platform globals rather than reporting all-false and omits workers and sharedArrayBuffer', () => {
    const g = globalThis as Record<string, unknown>;
    const prevWorker = g.Worker;
    const prevSab = g.SharedArrayBuffer;
    g.Worker = class FakeWorker {};
    g.SharedArrayBuffer = function FakeSab() {};
    try {
      const caps = capabilitiesFor('unknown');
      expect(caps.fetch).toBe(true);
      expect(caps.webStreams).toBe(true);
      expect(caps.cryptoSubtle).toBe(true);
      expect(caps.nodeStreams).toBe(false);
      expect(caps.fileSystem).toBe(false);
      expect('workers' in caps).toBe(false);
      expect('sharedArrayBuffer' in caps).toBe(false);
    } finally {
      if (prevWorker === undefined) delete g.Worker;
      else g.Worker = prevWorker;
      if (prevSab === undefined) delete g.SharedArrayBuffer;
      else g.SharedArrayBuffer = prevSab;
    }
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

  it('exposes telemetry and profiler capability flags per runtime without workers or sharedArrayBuffer', () => {
    const node = capabilitiesFor('node');
    expect('workers' in node).toBe(false);
    expect('sharedArrayBuffer' in node).toBe(false);
    expect(node.diagnosticsChannel).toBe(true);
    expect(node.eventLoopDelay).toBe(true);
    expect(node.v8Profiler).toBe(true);
    expect(node.jscProfiler).toBe(false);
    expect(node.denoMemory).toBe(false);
    expect(node.nativeOtelEnv).toBe(false);
    expect(node.highResMonotonicClock).toBe(true);

    const bun = capabilitiesFor('bun');
    expect('workers' in bun).toBe(false);
    expect('sharedArrayBuffer' in bun).toBe(false);
    expect(bun.diagnosticsChannel).toBe(true);
    expect(bun.eventLoopDelay).toBe(false);
    expect(bun.jscProfiler).toBe(true);
    expect(bun.v8Profiler).toBe(false);
    expect(bun.denoMemory).toBe(false);
    expect(bun.nativeOtelEnv).toBe(false);
    expect(bun.highResMonotonicClock).toBe(true);

    const deno = capabilitiesFor('deno');
    expect('workers' in deno).toBe(false);
    expect('sharedArrayBuffer' in deno).toBe(false);
    expect(deno.diagnosticsChannel).toBe(true);
    expect(deno.eventLoopDelay).toBe(false);
    expect(deno.denoMemory).toBe(true);
    expect(deno.nativeOtelEnv).toBe(true);
    expect(deno.v8Profiler).toBe(true);
    expect(deno.jscProfiler).toBe(false);
    expect(deno.highResMonotonicClock).toBe(true);

    const denoDeploy = capabilitiesFor('deno-deploy');
    expect('workers' in denoDeploy).toBe(false);
    expect('sharedArrayBuffer' in denoDeploy).toBe(false);
    expect(denoDeploy.nativeOtelEnv).toBe(true);
    expect(denoDeploy.diagnosticsChannel).toBe(false);
    expect(denoDeploy.eventLoopDelay).toBe(false);
    expect(denoDeploy.v8Profiler).toBe(false);
    expect(denoDeploy.jscProfiler).toBe(false);
    expect(denoDeploy.denoMemory).toBe(false);
    expect(denoDeploy.highResMonotonicClock).toBe(false);

    for (const edgeRt of ['cloudflare-workers', 'vercel-edge', 'edge'] as const) {
      const edge = capabilitiesFor(edgeRt);
      expect('workers' in edge).toBe(false);
      expect('sharedArrayBuffer' in edge).toBe(false);
      expect(edge.diagnosticsChannel).toBe(false);
      expect(edge.eventLoopDelay).toBe(false);
      expect(edge.highResMonotonicClock).toBe(false);
      expect(edge.v8Profiler).toBe(false);
      expect(edge.jscProfiler).toBe(false);
      expect(edge.denoMemory).toBe(false);
      expect(edge.nativeOtelEnv).toBe(false);
    }
  });
});
