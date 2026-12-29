import { describe, expect, it, vi } from 'vitest';
import {
  MIDDLEWARE_NAME_KEY,
  readStageDescriptor,
} from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import { getAuth } from '../context.js';
import {
  constantTimeEqualBytes,
  getWebhookContext,
  verifyWebhook,
  type WebhookReplayStore,
} from '../webhook.js';
import { createMemoryReplayStore } from '../testing.js';
import { catchMiddlewareError, createMockContext, runMiddleware } from './_helpers.js';

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

async function hmacHex(
  secret: string,
  timestamp: number,
  rawBody: Uint8Array,
  algorithm: 'SHA-256' | 'SHA-512' = 'SHA-256'
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: algorithm },
    false,
    ['sign']
  );
  const prefix = encoder.encode(`${String(timestamp)}.`);
  const payload = new Uint8Array(prefix.byteLength + rawBody.byteLength);
  payload.set(prefix, 0);
  payload.set(rawBody, prefix.byteLength);
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, payload)));
}

function createWebhookContext(
  rawBody: Uint8Array,
  headers: Record<string, string>,
  consumed = false
): Context {
  const ctx = createMockContext({
    method: 'POST',
    path: '/webhooks/stripe',
    headers,
  });
  Object.defineProperty(ctx, 'bodySource', {
    value: {
      consumed,
      contentLength: rawBody.byteLength,
      contentType: 'application/json',
      async buffer() {
        return rawBody;
      },
      async text() {
        return new TextDecoder().decode(rawBody);
      },
      async json() {
        return JSON.parse(new TextDecoder().decode(rawBody));
      },
      stream() {
        throw new Error('not used');
      },
    },
  });
  return ctx;
}

describe('verifyWebhook (Web Crypto HMAC + ReplayStore + WebhookVerificationContext)', () => {
  it('performs constant-time byte equality checks', () => {
    expect(constantTimeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(constantTimeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('verifies HMAC-SHA256 and HMAC-SHA512, sets non-user WebhookVerificationContext, and tags webhook-hmac capability', async () => {
    const nowSec = 1_700_000_000;
    const rawBody = encoder.encode('{"event":"invoice.paid","amount":4200}');
    const sig256 = await hmacHex('whsec_primary', nowSec, rawBody, 'SHA-256');
    const replayStore = createMemoryReplayStore({ clock: () => nowSec * 1000 });

    const mw = verifyWebhook({
      provider: 'stripe',
      secrets: ['whsec_primary'],
      algorithm: 'SHA-256',
      toleranceSeconds: 300,
      replayStore,
      clock: () => nowSec * 1000,
    });

    const desc = readStageDescriptor(mw);
    expect(desc?.capabilities).toContain('webhook-hmac');
    expect((mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'webhook:stripe'
    );

    const ctx = createWebhookContext(rawBody, {
      'x-webhook-timestamp': String(nowSec),
      'x-webhook-signature': sig256,
      'x-webhook-delivery-id': 'evt_1',
    });

    let nextCalled = false;
    await runMiddleware(mw, ctx, async () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(true);
    expect(getAuth(ctx)).toBeUndefined();

    const wh = getWebhookContext(ctx);
    expect(wh).toMatchObject({
      kind: 'webhook',
      verified: true,
      provider: 'stripe',
      deliveryId: 'evt_1',
      timestamp: nowSec,
      algorithm: 'SHA-256',
      keyIndex: 0,
    });
    expect(Object.isFrozen(wh)).toBe(true);

    // SHA-512
    const sig512 = await hmacHex('whsec_512', nowSec, rawBody, 'SHA-512');
    const mw512 = verifyWebhook({
      provider: 'github',
      secrets: ['whsec_512'],
      algorithm: 'SHA-512',
      clock: () => nowSec * 1000,
    });
    const ctx512 = createWebhookContext(rawBody, {
      'x-webhook-timestamp': String(nowSec),
      'x-webhook-signature': sig512,
    });
    await runMiddleware(mw512, ctx512, async () => {});
    expect(getWebhookContext(ctx512)?.algorithm).toBe('SHA-512');
  });

  it('supports multi-secret rotation and reports keyIndex=1 for the old secret', async () => {
    const nowSec = 1_700_000_000;
    const rawBody = encoder.encode('{"ok":true}');
    const oldSig = await hmacHex('old-secret', nowSec, rawBody);

    const mw = verifyWebhook({
      provider: 'billing',
      secrets: ['new-secret', 'old-secret'],
      clock: () => nowSec * 1000,
    });

    const ctx = createWebhookContext(rawBody, {
      'x-webhook-timestamp': String(nowSec),
      'x-webhook-signature': oldSig,
    });
    await runMiddleware(mw, ctx, async () => {});
    expect(getWebhookContext(ctx)?.keyIndex).toBe(1);
  });

  it('rejects tampered raw bodies and stale timestamps outside toleranceSeconds', async () => {
    const nowSec = 1_700_000_000;
    const origBody = encoder.encode('{"amount":100}');
    const tamperedBody = encoder.encode('{"amount":999}');
    const validSig = await hmacHex('whsec_test', nowSec, origBody);

    const replayStore: WebhookReplayStore = {
      claim: vi.fn(() => true),
    };
    const mw = verifyWebhook({
      provider: 'stripe',
      secrets: ['whsec_test'],
      toleranceSeconds: 60,
      replayStore,
      clock: () => nowSec * 1000,
    });

    const tamperedCtx = createWebhookContext(tamperedBody, {
      'x-webhook-timestamp': String(nowSec),
      'x-webhook-signature': validSig,
      'x-webhook-delivery-id': 'evt_tampered',
    });
    expect(await catchMiddlewareError(mw, tamperedCtx, async () => {})).toMatchObject({
      status: 401,
      code: 'AUTH_WEBHOOK_SIGNATURE_INVALID',
    });
    // Must verify signature BEFORE claiming deliveryId (prevents replay-store DoS)
    expect(replayStore.claim).not.toHaveBeenCalled();

    const staleTs = nowSec - 61;
    const staleSig = await hmacHex('whsec_test', staleTs, origBody);
    const staleCtx = createWebhookContext(origBody, {
      'x-webhook-timestamp': String(staleTs),
      'x-webhook-signature': staleSig,
      'x-webhook-delivery-id': 'evt_stale',
    });
    expect(await catchMiddlewareError(mw, staleCtx, async () => {})).toMatchObject({
      status: 401,
      code: 'AUTH_WEBHOOK_TIMESTAMP_EXPIRED',
    });
    expect(replayStore.claim).not.toHaveBeenCalled();

    const futureTs = nowSec + 61;
    const futureSig = await hmacHex('whsec_test', futureTs, origBody);
    const futureCtx = createWebhookContext(origBody, {
      'x-webhook-timestamp': String(futureTs),
      'x-webhook-signature': futureSig,
      'x-webhook-delivery-id': 'evt_future',
    });
    expect(await catchMiddlewareError(mw, futureCtx, async () => {})).toMatchObject({
      status: 401,
      code: 'AUTH_WEBHOOK_TIMESTAMP_EXPIRED',
    });
    expect(replayStore.claim).not.toHaveBeenCalled();
  });

  it('validates toleranceSeconds at startup', () => {
    expect(() =>
      verifyWebhook({ provider: 'stripe', secrets: ['s'], toleranceSeconds: -1 })
    ).toThrow(/toleranceSeconds/);
    expect(() =>
      verifyWebhook({ provider: 'stripe', secrets: ['s'], toleranceSeconds: Number.NaN })
    ).toThrow(/toleranceSeconds/);
    expect(() =>
      verifyWebhook({ provider: 'stripe', secrets: ['s'], toleranceSeconds: Number.POSITIVE_INFINITY })
    ).toThrow(/toleranceSeconds/);
  });

  it('rejects replayed deliveryId via atomic ReplayStore.claim() and fails closed (500) if claim() throws', async () => {
    const nowSec = 1_700_000_000;
    const rawBody = encoder.encode('{"event":"charge.succeeded"}');
    const sig = await hmacHex('whsec_replay', nowSec, rawBody);
    const claimSpy = vi.fn<WebhookReplayStore['claim']>();
    const backing = createMemoryReplayStore({ clock: () => nowSec * 1000 });
    claimSpy.mockImplementation((input) => backing.claim!(input));

    const mw = verifyWebhook({
      provider: 'stripe',
      secrets: ['whsec_replay'],
      toleranceSeconds: 300,
      replayStore: { claim: claimSpy },
      clock: () => nowSec * 1000,
    });

    const makeCtx = () =>
      createWebhookContext(rawBody, {
        'x-webhook-timestamp': String(nowSec),
        'x-webhook-signature': sig,
        'x-webhook-delivery-id': 'evt_dup',
      });

    await runMiddleware(mw, makeCtx(), async () => {});
    expect(claimSpy).toHaveBeenCalledWith({
      provider: 'stripe',
      deliveryId: 'evt_dup',
      expiresAt: expect.any(Number),
    });

    expect(await catchMiddlewareError(mw, makeCtx(), async () => {})).toMatchObject({
      status: 409,
      code: 'AUTH_WEBHOOK_REPLAYED',
    });

    const throwingMw = verifyWebhook({
      provider: 'stripe',
      secrets: ['whsec_replay'],
      replayStore: {
        async claim() {
          throw new Error('redis connection refused');
        },
      },
      clock: () => nowSec * 1000,
    });

    const err = await catchMiddlewareError(throwingMw, makeCtx(), async () => {});
    expect(err).toMatchObject({
      status: 500,
      code: 'AUTH_WEBHOOK_REPLAY_STORE_FAILED',
    });
  });

  it('rejects already-consumed bodySource and missing deliveryId when replayStore is enabled', async () => {
    const nowSec = 1_700_000_000;
    const rawBody = encoder.encode('{}');
    const sig = await hmacHex('whsec_x', nowSec, rawBody);

    const mw = verifyWebhook({
      provider: 'stripe',
      secrets: ['whsec_x'],
      replayStore: createMemoryReplayStore({ clock: () => nowSec * 1000 }),
      clock: () => nowSec * 1000,
    });

    const consumedCtx = createWebhookContext(
      rawBody,
      {
        'x-webhook-timestamp': String(nowSec),
        'x-webhook-signature': sig,
        'x-webhook-delivery-id': 'd1',
      },
      true
    );
    expect(await catchMiddlewareError(mw, consumedCtx, async () => {})).toMatchObject({
      status: 500,
      code: 'AUTH_WEBHOOK_BODY_CONSUMED',
    });

    const missingIdCtx = createWebhookContext(rawBody, {
      'x-webhook-timestamp': String(nowSec),
      'x-webhook-signature': sig,
    });
    expect(await catchMiddlewareError(mw, missingIdCtx, async () => {})).toMatchObject({
      status: 401,
      code: 'AUTH_WEBHOOK_DELIVERY_ID_MISSING',
    });
  });
});
