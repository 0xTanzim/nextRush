import type { Context } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { describe, expect, it, vi } from 'vitest';

import { createTelemetry, createTracedFetch, serverTiming } from '../index';

describe('createTracedFetch SSRF protection', () => {
  it('blocks WHATWG-normalized IPv6-mapped IPv4, CGNAT, link-local fe80::/10, and GCP metadata hosts', async () => {
    const fetchFn = vi.fn(async () => new Response('ok', { status: 200 }));
    const guarded = createTracedFetch(fetchFn, {});

    const blockedUrls = [
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'http://[::ffff:127.0.0.1]/admin',
      'http://[::ffff:172.16.0.1]/internal',
      'http://100.64.0.1/status',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://metadata.goog/computeMetadata/v1/',
      'http://[fe90::1]/',
    ];

    for (const url of blockedUrls) {
      await expect(guarded(url)).rejects.toThrow();
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('Server-Timing inbound header reflection protection', () => {
  it('never reflects inbound request Server-Timing header in serverTiming middleware while preserving outbound appends', async () => {
    const inboundHeaders: Record<string, string> = {
      'server-timing': 'injected-by-client;dur=999',
    };
    const outboundHeaders: Record<string, string> = {};
    const ctx = {
      status: 200,
      state: {},
      get(name: string) {
        return inboundHeaders[name.toLowerCase()];
      },
      set(name: string, value: string) {
        outboundHeaders[name] = value;
      },
    } as unknown as Context;

    const mw1 = serverTiming({ metric: 'db', exposeHeader: true, now: () => 10 });
    const mw2 = serverTiming({ metric: 'render', exposeHeader: true, now: () => 20 });

    await mw1(ctx, () => RESOLVED_PROMISE);
    await mw2(ctx, () => RESOLVED_PROMISE);

    expect(outboundHeaders['Server-Timing']).toBeDefined();
    expect(outboundHeaders['Server-Timing']).not.toContain('injected-by-client');
    expect(outboundHeaders['Server-Timing']).toContain('db;dur=');
    expect(outboundHeaders['Server-Timing']).toContain('render;dur=');
  });

  it('never reflects inbound request Server-Timing header in createTelemetry', async () => {
    const inboundHeaders: Record<string, string> = {
      'server-timing': 'spoofed;dur=123',
    };
    const outboundHeaders: Record<string, string> = {};
    const ctx = {
      method: 'GET',
      path: '/health',
      status: 200,
      state: {},
      get(name: string) {
        return inboundHeaders[name.toLowerCase()];
      },
      set(name: string, value: string) {
        outboundHeaders[name] = value;
      },
    } as unknown as Context;

    const tel = createTelemetry({ serviceName: 'test-svc', serverTiming: true });
    await tel.middleware()(ctx, () => RESOLVED_PROMISE);
    await tel.shutdown();

    expect(outboundHeaders['Server-Timing']).toBeDefined();
    expect(outboundHeaders['Server-Timing']).not.toContain('spoofed');
  });
});
