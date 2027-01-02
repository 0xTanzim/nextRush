import { describe, expect, it } from 'vitest';
import type { Context } from '@nextrush/types';
import { verifyWebhook } from '../webhook.js';
import { createMockContext, runMiddleware } from './_helpers.js';

const encoder = new TextEncoder();

async function hmacHex(secret: string, timestamp: number, body: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const prefix = encoder.encode(`${timestamp}.`);
  const payload = new Uint8Array(prefix.byteLength + body.byteLength);
  payload.set(prefix);
  payload.set(body, prefix.byteLength);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, payload));
  return Array.from(signature, (b) => b.toString(16).padStart(2, '0')).join('');
}

function requestContext(body: Uint8Array, headers: Record<string, string>): Context {
  const ctx = createMockContext({ method: 'POST', path: '/webhook', headers });
  Object.defineProperty(ctx, 'bodySource', {
    value: {
      consumed: false,
      contentLength: body.byteLength,
      contentType: 'application/json',
      async buffer() { return body; },
      async text() { return new TextDecoder().decode(body); },
      async json() { return JSON.parse(new TextDecoder().decode(body)); },
      stream() { throw new Error('not used'); },
    },
  });
  return ctx;
}

describe('red-team regression: webhook timestamp clock validation', () => {
  it('fails closed when the injected clock returns a non-finite value', async () => {
    const timestamp = 1_600_000_000;
    const body = encoder.encode('{"event":"payment.succeeded"}');
    const signature = await hmacHex('webhook-secret-test', timestamp, body);
    const middleware = verifyWebhook({
      provider: 'billing',
      secrets: ['webhook-secret-test'],
      toleranceSeconds: 60,
      clock: () => Number.NaN,
    });
    const ctx = requestContext(body, {
      'x-webhook-timestamp': String(timestamp),
      'x-webhook-signature': signature,
    });

    await expect(runMiddleware(middleware, ctx, async () => {})).rejects.toMatchObject({ status: 401 });
  });
});
