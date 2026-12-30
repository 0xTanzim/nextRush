import { isSafeCorrelationId, readActiveRequestId } from '@nextrush/errors';
import { isThenable } from '@nextrush/http-codec/thenable';
import {
  defineMiddleware,
  MIDDLEWARE_NAME_KEY,
  type DefineMiddlewareOptions,
} from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';
import { authConfigError, authzAuditFailedError, authzAuditRequiredError } from './errors.js';
import type { AuthAuditEvent, AuthAuditHook, AuthAuditOptions } from './types.js';

export type AuditPseudonymizeOptions = Pick<AuthAuditOptions, 'hashIdentifier' | 'auditHashSalt'>;

export function tagAuthMiddleware<T extends Middleware>(
  fn: T,
  options: DefineMiddlewareOptions
): T {
  const tagged = defineMiddleware(fn, options);
  Object.defineProperty(tagged, MIDDLEWARE_NAME_KEY, {
    value: options.name,
    enumerable: false,
    configurable: true,
  });
  return tagged;
}

export const MIN_AUDIT_HASH_SALT_LENGTH = 16;

export function assertMandatoryAuditConfig(options: AuthAuditOptions | undefined): void {
  if (options?.mandatoryAudit === true && typeof options.onDecision !== 'function') {
    throw authzAuditRequiredError();
  }
  if (options?.auditHashSalt !== undefined) {
    if (
      typeof options.auditHashSalt !== 'string' ||
      options.auditHashSalt.trim().length < MIN_AUDIT_HASH_SALT_LENGTH
    ) {
      throw authConfigError(
        `auditHashSalt must be a non-empty string with at least ${String(MIN_AUDIT_HASH_SALT_LENGTH)} non-whitespace characters`
      );
    }
  }
}

export function throwIfRequestAborted(ctx: Context): void {
  const signal = ctx.signal as AbortSignal | undefined;
  if (signal?.aborted === true) {
    const reason: unknown = signal.reason;
    if (reason instanceof Error) throw reason;
    throw new DOMException('Request aborted', 'AbortError');
  }
}

export function afterAudit(
  auditResult: void | Promise<void>,
  thenFn: () => void | Promise<void>
): void | Promise<void> {
  if (isThenable(auditResult)) {
    return Promise.resolve(auditResult).then(thenFn);
  }
  return thenFn();
}

export function computeDurationMs(startedAt: number, endedAt: number): number {
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return 0;
  const delta = endedAt - startedAt;
  return delta > 0 ? delta : 0;
}

export function readRequestId(ctx: Context): string | undefined {
  const fromState = readActiveRequestId(ctx);
  if (fromState !== undefined) return fromState;
  const direct = (ctx as { requestId?: unknown }).requestId;
  if (typeof direct === 'string' && isSafeCorrelationId(direct)) return direct;
  const header = ctx.get('x-request-id');
  return typeof header === 'string' && isSafeCorrelationId(header) ? header : undefined;
}

const AUDIT_ENCODER = new TextEncoder();
const SHA256_W = new Uint32Array(64);
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Salted128Hex(value: string, salt: string): string {
  const bytes = AUDIT_ENCODER.encode(`${String(salt.length)}:${salt}\0${value}`);
  const len = bytes.length;
  const paddedLen = (len + 9 + 63) & ~63;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  const bitLen = len * 8;
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      SHA256_W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = SHA256_W[i - 15] ?? 0;
      const w2 = SHA256_W[i - 2] ?? 0;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      SHA256_W[i] = ((SHA256_W[i - 16] ?? 0) + s0 + (SHA256_W[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + (SHA256_K[i] ?? 0) + (SHA256_W[i] ?? 0)) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return (
    `redacted:` +
    h0.toString(16).padStart(8, '0') +
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0')
  );
}

function redactIdentifier(value: string, options: AuditPseudonymizeOptions | undefined): string {
  if (options?.hashIdentifier !== undefined) {
    return options.hashIdentifier(value);
  }
  if (options?.auditHashSalt !== undefined && options.auditHashSalt.length > 0) {
    return sha256Salted128Hex(value, options.auditHashSalt);
  }
  return '[REDACTED]';
}

export function buildAuditEvent(
  base: AuthAuditEvent,
  minimize: boolean,
  options?: AuditPseudonymizeOptions
): AuthAuditEvent {
  if (!minimize) return Object.freeze(base);
  const out: {
    timestamp: number;
    stage: AuthAuditEvent['stage'];
    decision: AuthAuditEvent['decision'];
    reasonCode: string;
    reason?: string;
    httpStatus: number;
    provider?: string;
    method?: string;
    path?: string;
    requestId?: string;
    principalId?: string;
    tenantId?: string;
    sessionId?: string;
    impersonatorId?: string;
    crossTenant?: boolean;
    minimized: true;
    durationMs?: number;
    metadata?: Readonly<Record<string, unknown>>;
  } = {
    timestamp: base.timestamp,
    stage: base.stage,
    decision: base.decision,
    reasonCode: base.reasonCode,
    httpStatus: base.httpStatus,
    minimized: true,
  };
  if (base.provider !== undefined) out.provider = base.provider;
  if (base.method !== undefined) out.method = base.method;
  if (base.path !== undefined) out.path = base.path;
  if (base.requestId !== undefined) out.requestId = base.requestId;
  if (base.principalId !== undefined) out.principalId = redactIdentifier(base.principalId, options);
  if (base.tenantId !== undefined) out.tenantId = redactIdentifier(base.tenantId, options);
  if (base.sessionId !== undefined) out.sessionId = redactIdentifier(base.sessionId, options);
  if (base.impersonatorId !== undefined) {
    out.impersonatorId = redactIdentifier(base.impersonatorId, options);
  }
  if (base.crossTenant !== undefined) out.crossTenant = base.crossTenant;
  if (base.durationMs !== undefined) out.durationMs = base.durationMs;
  return Object.freeze(out);
}

export function emitAudit(
  hook: AuthAuditHook | undefined,
  mandatory: boolean,
  event: AuthAuditEvent,
  minimize: boolean,
  options?: AuditPseudonymizeOptions
): void | Promise<void> {
  if (hook === undefined) {
    if (mandatory) {
      throw authzAuditRequiredError();
    }
    return undefined;
  }
  const payload = buildAuditEvent(event, minimize, options);
  let result: void | Promise<void>;
  try {
    result = hook(payload);
  } catch (cause) {
    if (mandatory) {
      throw authzAuditFailedError('Mandatory authorization audit hook threw', { cause });
    }
    return undefined;
  }
  if (!isThenable(result)) {
    return undefined;
  }
  return Promise.resolve(result).catch((cause: unknown) => {
    if (mandatory) {
      throw authzAuditFailedError('Mandatory authorization audit hook rejected', { cause });
    }
  });
}
