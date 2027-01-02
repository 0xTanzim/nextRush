import { ConflictError, InternalServerError, UnauthorizedError } from '@nextrush/errors';
import { StageEffects, StageKind, WEBHOOK_CONTEXT_KEY } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { tagAuthMiddleware } from './audit.js';
import { authConfigError } from './errors.js';
import type { ReplayClaimInput, StateCarrier } from './types.js';

export { WEBHOOK_CONTEXT_KEY };

export type WebhookAlgorithm = 'SHA-256' | 'SHA-512';

export type WebhookSignatureEncoding = 'hex' | 'base64' | 'base64url';

export interface WebhookReplayStore {
  claim(input: ReplayClaimInput): boolean | Promise<boolean>;
}

export interface WebhookVerificationContext {
  readonly kind: 'webhook';
  readonly verified: true;
  readonly provider: string;
  readonly deliveryId?: string;
  readonly timestamp: number;
  readonly algorithm: WebhookAlgorithm;
  readonly keyIndex: number;
  readonly rawBody: Uint8Array;
}

export interface VerifyWebhookOptions {
  readonly provider: string;
  readonly secrets: readonly string[];
  readonly algorithm?: WebhookAlgorithm;
  readonly signatureHeader?: string;
  readonly signatureEncoding?: WebhookSignatureEncoding;
  readonly signaturePrefix?: string;
  readonly timestampHeader?: string;
  readonly deliveryIdHeader?: string;
  readonly toleranceSeconds?: number;
  readonly replayStore?: WebhookReplayStore;
  readonly buildSignedPayload?: (timestamp: number, rawBody: Uint8Array) => Uint8Array;
  readonly getRawBody?: (ctx: Context) => Uint8Array | string | Promise<Uint8Array | string>;
  readonly clock?: () => number;
  readonly name?: string;
}

const encoder = new TextEncoder();
const HEX_PATTERN = /^[0-9a-fA-F]+$/;
const INT_PATTERN = /^\d+$/;

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const len = a.byteLength;
  if (len !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < len; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function decodeHex(value: string): Uint8Array | undefined {
  if (value.length === 0 || value.length % 2 !== 0 || !HEX_PATTERN.test(value)) {
    return undefined;
  }
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.byteLength; i++) {
    out[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function decodeBase64(value: string, urlSafe: boolean): Uint8Array | undefined {
  if (value.length === 0) return undefined;
  try {
    const normalized = urlSafe ? value.replaceAll('-', '+').replaceAll('_', '/') : value;
    const padLen = urlSafe ? (4 - (normalized.length % 4)) % 4 : 0;
    const binary = atob(normalized + '='.repeat(padLen));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return undefined;
  }
}

function decodeSignature(
  headerValue: string,
  encoding: WebhookSignatureEncoding,
  prefix: string | undefined
): Uint8Array | undefined {
  let raw = headerValue.trim();
  if (prefix !== undefined && prefix.length > 0) {
    if (!raw.startsWith(prefix)) return undefined;
    raw = raw.slice(prefix.length);
  }
  if (encoding === 'hex') return decodeHex(raw);
  if (encoding === 'base64url') return decodeBase64(raw, true);
  return decodeBase64(raw, false);
}

function defaultSignedPayload(timestamp: number, rawBody: Uint8Array): Uint8Array {
  const prefix = encoder.encode(`${String(timestamp)}.`);
  const out = new Uint8Array(prefix.byteLength + rawBody.byteLength);
  out.set(prefix, 0);
  out.set(rawBody, prefix.byteLength);
  return out;
}

async function computeHmac(
  key: CryptoKey,
  payload: Uint8Array
): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.sign('HMAC', key, payload as BufferSource)
  );
}

export function getWebhookContext(ctx: StateCarrier): WebhookVerificationContext | undefined {
  const state = ctx.state as unknown;
  if (typeof state !== 'object' || state === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(state, WEBHOOK_CONTEXT_KEY);
  if (descriptor === undefined || !('value' in descriptor)) return undefined;
  const value: unknown = descriptor.value;
  if (typeof value !== 'object' || value === null) return undefined;
  return (value as { kind?: unknown; verified?: unknown }).kind === 'webhook' &&
    (value as { verified?: unknown }).verified === true
    ? (value as WebhookVerificationContext)
    : undefined;
}

export function requireWebhookContext(ctx: StateCarrier): WebhookVerificationContext {
  const wh = getWebhookContext(ctx);
  if (wh === undefined) {
    throw new UnauthorizedError('Verified webhook context is required', {
      code: 'AUTH_WEBHOOK_SIGNATURE_INVALID',
      fix: 'Mount verifyWebhook() before this webhook handler.',
    });
  }
  return wh;
}

export function verifyWebhook(options: VerifyWebhookOptions): Middleware {
  if (typeof options.provider !== 'string' || options.provider.length === 0) {
    throw authConfigError('verifyWebhook() requires a non-empty provider name');
  }
  const rawSecrets: unknown = options.secrets;
  if (!Array.isArray(rawSecrets) || rawSecrets.length === 0) {
    throw authConfigError('verifyWebhook() requires a non-empty secrets array');
  }
  const secretsSnapshot: string[] = [];
  for (let i = 0; i < rawSecrets.length; i++) {
    const s: unknown = rawSecrets[i];
    if (typeof s !== 'string' || s.length === 0) {
      throw authConfigError(`verifyWebhook(): secret at index ${String(i)} must be a non-empty string`);
    }
    secretsSnapshot.push(s);
  }
  const rawAlgorithm: unknown = options.algorithm ?? 'SHA-256';
  if (rawAlgorithm !== 'SHA-256' && rawAlgorithm !== 'SHA-512') {
    throw authConfigError(`verifyWebhook(): unsupported HMAC algorithm "${String(rawAlgorithm)}"`);
  }
  const algorithm: WebhookAlgorithm = rawAlgorithm;
  const replayStore = options.replayStore;
  if (replayStore !== undefined && typeof replayStore.claim !== 'function') {
    throw authConfigError('verifyWebhook(): replayStore must implement atomic claim()');
  }

  const provider = options.provider;
  const signatureHeader = (options.signatureHeader ?? 'x-webhook-signature').toLowerCase();
  const signatureEncoding: WebhookSignatureEncoding = options.signatureEncoding ?? 'hex';
  const signaturePrefix = options.signaturePrefix;
  const timestampHeader = (options.timestampHeader ?? 'x-webhook-timestamp').toLowerCase();
  const deliveryIdHeader = (options.deliveryIdHeader ?? 'x-webhook-delivery-id').toLowerCase();
  const toleranceSeconds = options.toleranceSeconds ?? 300;
  if (typeof toleranceSeconds !== 'number' || !Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) {
    throw authConfigError('verifyWebhook(): toleranceSeconds must be a finite number >= 0');
  }
  const buildSignedPayload = options.buildSignedPayload ?? defaultSignedPayload;
  const getRawBody = options.getRawBody;
  const clock = options.clock ?? Date.now;
  const name = options.name ?? `webhook:${provider}`;

  let keyPromises: Promise<CryptoKey[]> | undefined;
  const getKeys = (): Promise<CryptoKey[]> => {
    keyPromises ??= Promise.all(
      secretsSnapshot.map((secret) =>
        crypto.subtle.importKey(
          'raw',
          encoder.encode(secret),
          { name: 'HMAC', hash: algorithm },
          false,
          ['sign']
        )
      )
    );
    return keyPromises;
  };

  const mw: Middleware = async (ctx: Context, next: Next): Promise<void> => {
    const rawTs = ctx.get(timestampHeader);
    if (rawTs === undefined || !INT_PATTERN.test(rawTs.trim())) {
      throw new UnauthorizedError('Missing or invalid webhook timestamp header', {
        code: 'AUTH_WEBHOOK_TIMESTAMP_INVALID',
        fix: `Send a Unix epoch seconds integer in the "${timestampHeader}" header.`,
      });
    }
    const timestamp = Number.parseInt(rawTs.trim(), 10);
    const nowMs = clock();
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      throw new UnauthorizedError('Invalid webhook verifier clock timestamp', {
        code: 'AUTH_WEBHOOK_TIMESTAMP_INVALID',
        fix: 'Ensure verifyWebhook({ clock }) returns a finite Unix epoch millisecond value.',
      });
    }
    const nowSec = Math.floor(nowMs / 1000);
    if (!Number.isSafeInteger(timestamp) || Math.abs(nowSec - timestamp) > toleranceSeconds) {
      throw new UnauthorizedError('Webhook timestamp is outside the allowed tolerance window', {
        code: 'AUTH_WEBHOOK_TIMESTAMP_EXPIRED',
        fix: 'Re-sign the webhook with a current Unix timestamp within toleranceSeconds.',
      });
    }

    const rawSig = ctx.get(signatureHeader);
    if (rawSig === undefined || rawSig.trim().length === 0) {
      throw new UnauthorizedError('Missing webhook signature header', {
        code: 'AUTH_WEBHOOK_SIGNATURE_INVALID',
        fix: `Provide the HMAC-${algorithm} signature in the "${signatureHeader}" header.`,
      });
    }
    const providedSig = decodeSignature(rawSig, signatureEncoding, signaturePrefix);
    if (providedSig === undefined) {
      throw new UnauthorizedError('Malformed webhook signature encoding', {
        code: 'AUTH_WEBHOOK_SIGNATURE_INVALID',
        fix: `Encode the HMAC-${algorithm} signature using ${signatureEncoding}.`,
      });
    }

    let rawBody: Uint8Array;
    if (getRawBody !== undefined) {
      const provided = await getRawBody(ctx);
      rawBody = typeof provided === 'string' ? encoder.encode(provided) : new Uint8Array(provided);
    } else {
      const source: unknown = ctx.bodySource;
      const bodySource =
        typeof source === 'object' &&
        source !== null &&
        typeof (source as { buffer?: unknown }).buffer === 'function'
          ? (source as { consumed: boolean; buffer: () => Promise<Uint8Array> })
          : undefined;
      if (bodySource !== undefined && !bodySource.consumed) {
        rawBody = new Uint8Array(await bodySource.buffer());
      } else {
        const fallbackRaw: unknown = (ctx as { rawBody?: unknown }).rawBody;
        if (fallbackRaw instanceof Uint8Array) {
          rawBody = new Uint8Array(fallbackRaw);
        } else if (bodySource === undefined) {
          throw new InternalServerError('Raw request body source is unavailable for webhook verification', {
            code: 'AUTH_WEBHOOK_BODY_CONSUMED',
            fix: 'Verify webhooks before body-parsing middleware, enable bodyParser({ rawBody: true }), or pass getRawBody().',
          });
        } else {
          throw new InternalServerError('Request body was already consumed before webhook verification', {
            code: 'AUTH_WEBHOOK_BODY_CONSUMED',
            fix: 'Mount verifyWebhook() before bodyParser(), enable bodyParser({ rawBody: true }), or pass getRawBody().',
          });
        }
      }
    }

    const signedPayload = buildSignedPayload(timestamp, rawBody);
    const keys = await getKeys();
    let matchedIndex = -1;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key === undefined) continue;
      const expected = await computeHmac(key, signedPayload);
      if (constantTimeEqualBytes(expected, providedSig) && matchedIndex === -1) {
        matchedIndex = i;
      }
    }

    if (matchedIndex === -1) {
      throw new UnauthorizedError('Invalid webhook HMAC signature', {
        code: 'AUTH_WEBHOOK_SIGNATURE_INVALID',
        fix: 'Sign "<timestamp>.<rawBody>" with an active webhook secret and resend.',
      });
    }

    const deliveryIdHeaderValue = ctx.get(deliveryIdHeader)?.trim();
    const deliveryId =
      deliveryIdHeaderValue !== undefined && deliveryIdHeaderValue.length > 0
        ? deliveryIdHeaderValue
        : undefined;

    if (replayStore !== undefined) {
      if (deliveryId === undefined) {
        throw new UnauthorizedError('Missing webhook delivery ID header required for replay protection', {
          code: 'AUTH_WEBHOOK_DELIVERY_ID_MISSING',
          fix: `Send a unique delivery identifier in the "${deliveryIdHeader}" header.`,
        });
      }
      const expiresAt = (timestamp + toleranceSeconds + 1) * 1000;
      let claimed: boolean;
      try {
        claimed = await replayStore.claim({ provider, deliveryId, expiresAt });
      } catch (cause) {
        throw new InternalServerError('Webhook replay protection store failed', {
          code: 'AUTH_WEBHOOK_REPLAY_STORE_FAILED',
          expose: false,
          cause,
          fix: 'Restore the ReplayStore backend before accepting webhook deliveries.',
        });
      }
      if (!claimed) {
        throw new ConflictError('Webhook delivery has already been processed', {
          code: 'AUTH_WEBHOOK_REPLAYED',
          fix: 'Ignore duplicate deliveries or send a new unique delivery ID.',
        });
      }
    }

    const webhookCtx: WebhookVerificationContext = Object.freeze({
      kind: 'webhook',
      verified: true,
      provider,
      ...(deliveryId !== undefined ? { deliveryId } : {}),
      timestamp,
      algorithm,
      keyIndex: matchedIndex,
      rawBody,
    });

    Object.defineProperty(ctx.state, WEBHOOK_CONTEXT_KEY, {
      value: webhookCtx,
      enumerable: false,
      writable: false,
      configurable: true,
    });

    await next();
  };

  return tagAuthMiddleware(mw, {
    name,
    category: 'auth',
    kind: StageKind.GUARD,
    effects: StageEffects.READS_BODY,
    capabilities: ['webhook-hmac'],
  });
}
