import { describe, expect, it, vi } from 'vitest';
import {
  computeBackoffDelayMs,
  createOtlpHttpTransport,
  isRetryableHttpStatus,
  parseRetryAfterMs,
} from '../index';

const PAYLOAD = new Uint8Array([1, 2, 3]);

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('retry helpers', () => {
  it('classifies retryable statuses', () => {
    for (const status of [429, 502, 503, 504]) expect(isRetryableHttpStatus(status)).toBe(true);
    for (const status of [200, 400, 401, 500]) expect(isRetryableHttpStatus(status)).toBe(false);
  });

  it('parses Retry-After seconds, dates and invalid values', () => {
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs('')).toBeUndefined();
    expect(parseRetryAfterMs('   ')).toBeUndefined();
    expect(parseRetryAfterMs('2')).toBe(2000);
    expect(parseRetryAfterMs('0')).toBe(0);
    expect(parseRetryAfterMs('not-a-date')).toBeUndefined();
    const future = new Date(Date.now() + 4000).toUTCString();
    expect(parseRetryAfterMs(future)).toBeGreaterThan(0);
  });

  it('computes backoff from Retry-After or exponential jitter', () => {
    expect(computeBackoffDelayMs(0, 200, 5000, 1234)).toBe(1234);
    expect(computeBackoffDelayMs(0, 200, 5000, 99999)).toBe(5000);
    expect(computeBackoffDelayMs(0, 200, 5000, -1, () => 0)).toBe(100);
    expect(computeBackoffDelayMs(3, 100, 5000, undefined, () => 1)).toBe(800);
  });
});

describe('OTLP HTTP transport', () => {
  it('resolves per-signal URLs and appends the default path', async () => {
    const seen: string[] = [];
    const transport = createOtlpHttpTransport({
      endpoint: 'https://collector.example',
      tracesUrl: 'https://collector.example/custom/traces',
      fetch: (async (url: RequestInfo | URL) => {
        seen.push(url as string);
        return new Response(null, { status: 204 });
      }),
    });
    await transport.send('traces', PAYLOAD, {}, new AbortController().signal);
    await transport.send('metrics', PAYLOAD, {}, new AbortController().signal);
    await transport.send('logs', PAYLOAD, {}, new AbortController().signal);
    await transport.send('profiles', PAYLOAD, {}, new AbortController().signal);
    expect(seen).toEqual([
      'https://collector.example/custom/traces',
      'https://collector.example/v1/metrics',
      'https://collector.example/v1/logs',
      'https://collector.example/v1/profiles',
    ]);
  });

  it('rejects non-http schemes and private hosts under the SSRF policy', async () => {
    const transport = createOtlpHttpTransport({ endpoint: 'ftp://collector.example' });
    await expect(transport.send('traces', PAYLOAD, {}, new AbortController().signal)).rejects.toThrow(
      /scheme "ftp:" is not allowed/,
    );

    for (const host of [
      'http://10.1.2.3',
      'http://169.254.169.254',
      'http://172.16.0.9',
      'http://192.168.0.1',
      'http://100.64.0.1',
      'http://0.0.0.0',
      'http://[fd00:ec2::254]:4318',
      'http://metadata.google.internal',
    ]) {
      const blocked = createOtlpHttpTransport({ endpoint: host });
      await expect(blocked.send('traces', PAYLOAD, {}, new AbortController().signal)).rejects.toThrow(
        /blocked by SSRF policy/,
      );
    }
  });

  it('allows loopback and explicitly allowed private targets without following redirects', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const loopback = createOtlpHttpTransport({ endpoint: 'http://127.0.0.1:4318', fetch: fetchFn });
    expect((await loopback.send('traces', PAYLOAD, {}, new AbortController().signal)).status).toBe(204);
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', redirect: 'manual' });

    const explicit = createOtlpHttpTransport({
      endpoint: 'http://10.1.2.3:4318',
      allowPrivateTargets: true,
      fetch: fetchFn,
    });
    expect((await explicit.send('traces', PAYLOAD, {}, new AbortController().signal)).status).toBe(204);
  });

  it('returns a bounded error body and Retry-After for failures', async () => {
    const transport = createOtlpHttpTransport({
      endpoint: 'https://collector.example',
      fetch: (async () =>
        new Response('server exploded', {
          status: 503,
          headers: { 'retry-after': '2' },
        })),
    });
    const result = await transport.send('traces', PAYLOAD, {}, new AbortController().signal);
    expect(result.status).toBe(503);
    expect(result.retryAfterMs).toBe(2000);
    expect(result.errorBody).toBe('server exploded');
  });

  it('parses partial success from a JSON 2xx response', async () => {
    const transport = createOtlpHttpTransport({
      endpoint: 'https://collector.example',
      fetch: (async () =>
        jsonResponse({
          partialSuccess: { rejectedSpans: '3', errorMessage: 'too many' },
        })),
    });
    const result = await transport.send('traces', PAYLOAD, {}, new AbortController().signal);
    expect(result.status).toBe(200);
    expect(result.partialSuccess?.rejectedSpans).toBe(3);
    expect(result.partialSuccess?.errorMessage).toBe('too many');
  });

  it('ignores an empty or meaningless partial success payload', async () => {
    for (const body of [{}, { partialSuccess: {} }, { partialSuccess: { rejectedSpans: 0 } }]) {
      const transport = createOtlpHttpTransport({
        endpoint: 'https://collector.example',
        fetch: (async () => jsonResponse(body)),
      });
      const result = await transport.send('traces', PAYLOAD, {}, new AbortController().signal);
      expect(result.partialSuccess).toBeUndefined();
    }

    const invalid = createOtlpHttpTransport({
      endpoint: 'https://collector.example',
      fetch: (async () =>
        new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } })),
    });
    expect((await invalid.send('traces', PAYLOAD, {}, new AbortController().signal)).partialSuccess).toBeUndefined();
  });

  it('copies a subarray payload and cancels a non-json body', async () => {
    let receivedLength = 0;
    const transport = createOtlpHttpTransport({
      endpoint: 'https://collector.example',
      fetch: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = init?.body as Uint8Array;
        receivedLength = body.byteLength;
        return new Response('plain', { status: 200, headers: { 'content-type': 'text/plain' } });
      }),
    });
    const backing = new Uint8Array(16);
    const view = backing.subarray(4, 8);
    const result = await transport.send('traces', view, {}, new AbortController().signal);
    expect(receivedLength).toBe(4);
    expect(result.status).toBe(200);
  });

  it('merges base and per-call headers', async () => {
    let headers: Record<string, string> = {};
    const transport = createOtlpHttpTransport({
      endpoint: 'https://collector.example',
      headers: { 'x-base': 'yes', 'x-both': 'base' },
      fetch: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        headers = init?.headers as Record<string, string>;
        return new Response(null, { status: 204 });
      }),
    });
    await transport.send('traces', PAYLOAD, { 'x-both': 'call', 'x-call': '1' }, new AbortController().signal);
    expect(headers['x-base']).toBe('yes');
    expect(headers['x-both']).toBe('call');
    expect(headers['x-call']).toBe('1');
  });
});
