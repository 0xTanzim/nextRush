import { isHttpToken } from '@nextrush/http-codec/http';
import { MAX_SCOPE_DEPTH } from '@nextrush/stage-meta';
import type { ScopeNode, Tenant } from '@nextrush/types';
import { configError, invalidRecordError, tokenInvalidError } from './errors.js';
import {
  isId,
  isRecord,
  isRegionOrCell,
  isSource,
  isVersion,
  makeRef,
  readPath,
  registerSelectorKind,
  registerSignedTrustHook,
} from './isolation.js';
import type { NamedSelector, TenantRequest } from './types.js';

const DEFAULT_MAX_TOKEN_BYTES = 4_096;
const DEFAULT_CLOCK_SKEW_MS = 5_000;
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8', { fatal: true });

export interface TenantReplayStore {
  claim(jti: string, ttlSec: number): boolean | Promise<boolean>;
}

export interface TenantPropagationClaims<K extends string = string> {
  readonly iss: string;
  readonly aud: string;
  readonly iat: number;
  readonly exp: number;
  readonly jti?: string;
  readonly tid: string;
  readonly path: readonly ScopeNode<K>[];
  readonly ver?: number;
  readonly region?: string;
  readonly cell?: string;
  readonly sub?: string;
  readonly data?: unknown;
}

export interface TenantSignerOptions {
  readonly issuer: string;
  readonly activeKeyId: string;
  readonly keys: Readonly<Record<string, string | Uint8Array>>;
  readonly ttlMs: number;
  readonly clock?: () => number;
}

export interface TenantSignOptions {
  readonly audience: string;
  readonly jti?: string;
  readonly sub?: string;
  readonly includeData?: boolean;
}

export interface TenantSigner {
  sign(tenant: Tenant<unknown>, options: TenantSignOptions): Promise<string>;
}

export interface TenantVerifierOptions {
  readonly audience: string;
  readonly allowedIssuers: readonly string[];
  readonly keys: Readonly<Record<string, string | Uint8Array>>;
  readonly clockSkewMs?: number;
  readonly allowedRegions?: readonly string[];
  readonly maxTokenBytes?: number;
  readonly maxPathDepth?: number;
  readonly replayStore?: TenantReplayStore;
  readonly clock?: () => number;
}

export interface TenantVerifier {
  readonly maxTokenBytes: number;
  verify(token: string): Promise<TenantPropagationClaims>;
}

export interface TrustSignedOptions<TSource extends string = 'signed'> {
  readonly header?: string;
  readonly mode?: 'load' | 'claims';
  readonly name?: TSource;
}

export interface TenantQueueEnvelope<K extends string = string> {
  readonly v: 1;
  readonly tenantId: string;
  readonly path: readonly ScopeNode<K>[];
  readonly version?: number;
  readonly region?: string;
  readonly cell?: string;
  readonly actorId?: string;
}

function toBytes(secret: string | Uint8Array): Uint8Array<ArrayBuffer> {
  const raw = typeof secret === 'string' ? ENCODER.encode(secret) : secret;
  const copy = new Uint8Array(new ArrayBuffer(raw.byteLength));
  copy.set(raw);
  return copy;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(encoded: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return undefined;
  const pad = encoded.length % 4 === 0 ? '' : '='.repeat(4 - (encoded.length % 4));
  let binary: string;
  try {
    binary = atob(encoded.replaceAll('-', '+').replaceAll('_', '/') + pad);
  } catch {
    return undefined;
  }
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function createKeyCache(keys: Readonly<Record<string, string | Uint8Array>>) {
  const cache = new Map<string, CryptoKey>();
  return async (kid: string, usage: 'sign' | 'verify'): Promise<CryptoKey | undefined> => {
    const cacheKey = `${usage}:${kid}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) return cached;
    if (!Object.hasOwn(keys, kid)) return undefined;
    const secret = keys[kid];
    if (secret === undefined) return undefined;
    const raw = toBytes(secret);
    if (raw.byteLength < 16) {
      throw configError(`HMAC key "${kid}" must be at least 16 bytes.`);
    }
    const key = await crypto.subtle.importKey(
      'raw',
      raw,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      [usage]
    );
    cache.set(cacheKey, key);
    return key;
  };
}

export function createTenantSigner(options: TenantSignerOptions): TenantSigner {
  if (!isId(options.issuer)) throw configError('createTenantSigner() requires a valid issuer.');
  if (!isId(options.activeKeyId)) throw configError('createTenantSigner() requires a valid activeKeyId.');
  if (!isRecord(options.keys) || !Object.hasOwn(options.keys, options.activeKeyId)) {
    throw configError('createTenantSigner() activeKeyId must exist in keys.');
  }
  if (typeof options.ttlMs !== 'number' || !Number.isFinite(options.ttlMs) || options.ttlMs <= 0) {
    throw configError('createTenantSigner() ttlMs must be a positive finite number.');
  }
  const clock = options.clock ?? Date.now;
  const getKey = createKeyCache(options.keys);

  return Object.freeze({
    async sign(tenant: Tenant<unknown>, signOptions: TenantSignOptions): Promise<string> {
      if (!isId(signOptions.audience)) throw configError('sign() requires a valid audience.');
      const key = await getKey(options.activeKeyId, 'sign');
      if (key === undefined) throw configError('Active signing key could not be loaded.');
      const nowMs = clock();
      if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
        throw configError('createTenantSigner() clock must return a finite timestamp.');
      }
      const iat = Math.floor(nowMs / 1000);
      const exp = iat + Math.ceil(options.ttlMs / 1000);
      const claims: Record<string, unknown> = {
        iss: options.issuer,
        aud: signOptions.audience,
        iat,
        exp,
        tid: tenant.tenantId,
        path: tenant.path,
      };
      claims.jti = signOptions.jti ?? crypto.randomUUID();
      if (signOptions.sub !== undefined) claims.sub = signOptions.sub;
      if (tenant.version !== undefined) claims.ver = tenant.version;
      if (tenant.region !== undefined) claims.region = tenant.region;
      if (tenant.cell !== undefined) claims.cell = tenant.cell;
      if (signOptions.includeData === true) claims.data = tenant.data;

      const payloadB64 = toBase64Url(ENCODER.encode(JSON.stringify(claims)));
      const signingInput = `v1.${options.activeKeyId}.${payloadB64}`;
      const sigBuffer = await crypto.subtle.sign('HMAC', key, ENCODER.encode(signingInput));
      const token = `${signingInput}.${toBase64Url(new Uint8Array(sigBuffer))}`;
      if (ENCODER.encode(token).byteLength > DEFAULT_MAX_TOKEN_BYTES) {
        throw invalidRecordError('Signed tenant token exceeds 4096 bytes.');
      }
      return token;
    },
  });
}

export function createTenantVerifier(options: TenantVerifierOptions): TenantVerifier {
  if (!isId(options.audience)) throw configError('createTenantVerifier() requires a valid audience.');
  if (!Array.isArray(options.allowedIssuers) || options.allowedIssuers.length === 0) {
    throw configError('createTenantVerifier() requires at least one allowedIssuer.');
  }
  const issuers = new Set(options.allowedIssuers);
  const allowedRegions = options.allowedRegions === undefined ? undefined : new Set(options.allowedRegions);
  const rawClockSkewMs = options.clockSkewMs ?? DEFAULT_CLOCK_SKEW_MS;
  if (typeof rawClockSkewMs !== 'number' || !Number.isFinite(rawClockSkewMs) || rawClockSkewMs < 0) {
    throw configError('createTenantVerifier() clockSkewMs must be a finite number >= 0.');
  }
  const rawMaxTokenBytes = options.maxTokenBytes ?? DEFAULT_MAX_TOKEN_BYTES;
  if (typeof rawMaxTokenBytes !== 'number' || !Number.isSafeInteger(rawMaxTokenBytes) || rawMaxTokenBytes <= 0) {
    throw configError('createTenantVerifier() maxTokenBytes must be a positive safe integer.');
  }
  const rawMaxPathDepth = options.maxPathDepth ?? MAX_SCOPE_DEPTH;
  if (typeof rawMaxPathDepth !== 'number' || !Number.isSafeInteger(rawMaxPathDepth) || rawMaxPathDepth < 0) {
    throw configError('createTenantVerifier() maxPathDepth must be a non-negative safe integer.');
  }
  const clockSkewSec = rawClockSkewMs / 1000;
  const maxTokenBytes = rawMaxTokenBytes;
  const maxPathDepth = Math.min(rawMaxPathDepth, MAX_SCOPE_DEPTH);
  const clock = options.clock ?? Date.now;
  const getKey = createKeyCache(options.keys);

  return Object.freeze({
    maxTokenBytes,
    async verify(token: string): Promise<TenantPropagationClaims> {
      if (typeof token !== 'string' || token.length === 0) {
        throw tokenInvalidError('Missing tenant propagation token');
      }
      if (ENCODER.encode(token).byteLength > maxTokenBytes) {
        throw tokenInvalidError('Tenant propagation token exceeds maximum size');
      }
      const parts = token.split('.');
      if (parts.length !== 4 || parts[0] !== 'v1') {
        throw tokenInvalidError('Malformed tenant propagation token');
      }
      const kid = parts[1];
      const payloadB64 = parts[2];
      const sigB64 = parts[3];
      if (!kid || !payloadB64 || !sigB64 || !isId(kid)) {
        throw tokenInvalidError('Malformed tenant propagation token header');
      }
      const key = await getKey(kid, 'verify');
      if (key === undefined) throw tokenInvalidError('Unknown signing key id');
      const sigBytes = fromBase64Url(sigB64);
      const payloadBytes = fromBase64Url(payloadB64);
      if (sigBytes === undefined || payloadBytes === undefined) {
        throw tokenInvalidError('Malformed base64url encoding');
      }
      const signingInput = `v1.${kid}.${payloadB64}`;
      const validSig = await crypto.subtle.verify('HMAC', key, sigBytes, ENCODER.encode(signingInput));
      if (!validSig) throw tokenInvalidError('Invalid token signature');

      let parsed: unknown;
      try {
        parsed = JSON.parse(DECODER.decode(payloadBytes));
      } catch {
        throw tokenInvalidError('Invalid token JSON payload');
      }
      if (!isRecord(parsed)) throw tokenInvalidError('Invalid token claims');

      const { iss, aud, iat, exp, jti, tid, path: rawPath, ver, region, cell, sub, data } = parsed;
      if (typeof iss !== 'string' || !issuers.has(iss)) {
        throw tokenInvalidError('Untrusted token issuer');
      }
      if (aud !== options.audience) {
        throw tokenInvalidError('Token audience mismatch');
      }
      const nowMs = clock();
      if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
        throw tokenInvalidError('Invalid verifier clock timestamp');
      }
      const nowSec = nowMs / 1000;
      if (typeof iat !== 'number' || typeof exp !== 'number' || !Number.isFinite(iat) || !Number.isFinite(exp)) {
        throw tokenInvalidError('Invalid token timestamps');
      }
      if (exp <= iat) {
        throw tokenInvalidError('Token expiration must be after issuance');
      }
      if (iat > nowSec + clockSkewSec || exp <= nowSec - clockSkewSec) {
        throw tokenInvalidError('Token expired or not yet valid');
      }
      if (!isId(tid)) throw tokenInvalidError('Invalid tenant id claim');
      const path = readPath(rawPath);
      if (path === undefined || path.length > maxPathDepth) {
        throw tokenInvalidError('Invalid tenant scope path claim');
      }
      if (ver !== undefined && !isVersion(ver)) throw tokenInvalidError('Invalid version claim');
      if (region !== undefined && !isRegionOrCell(region)) throw tokenInvalidError('Invalid region claim');
      if (cell !== undefined && !isRegionOrCell(cell)) throw tokenInvalidError('Invalid cell claim');
      if (sub !== undefined && !isId(sub)) throw tokenInvalidError('Invalid actor subject claim');
      if (allowedRegions !== undefined && (region === undefined || !allowedRegions.has(region))) {
        throw tokenInvalidError('Token region not allowed on this deployment');
      }
      if (options.replayStore !== undefined && jti === undefined) {
        throw tokenInvalidError('Missing jti claim required by replayStore');
      }
      if (jti !== undefined) {
        if (typeof jti !== 'string' || !isId(jti)) throw tokenInvalidError('Invalid jti claim');
        if (options.replayStore !== undefined) {
          const ttlSec = Math.max(1, Math.ceil(exp - nowSec + clockSkewSec));
          const ok = await options.replayStore.claim(jti, ttlSec);
          if (!ok) throw tokenInvalidError('Token replay detected');
        }
      }

      return Object.freeze({
        iss,
        aud,
        iat,
        exp,
        tid,
        path,
        ...(jti === undefined ? {} : { jti }),
        ...(ver === undefined ? {} : { ver }),
        ...(region === undefined ? {} : { region }),
        ...(cell === undefined ? {} : { cell }),
        ...(sub === undefined ? {} : { sub }),
        ...(data === undefined ? {} : { data }),
      });
    },
  });
}

function readTokenHeader(req: TenantRequest, headerName: string): string | undefined {
  if (isRecord(req.headers)) {
    let found: string | undefined;
    for (const key of Object.keys(req.headers)) {
      if (key.toLowerCase() !== headerName) continue;
      const raw = req.headers[key];
      if (raw === undefined) continue;
      if (typeof raw !== 'string') throw tokenInvalidError('Malformed tenant token header');
      if (found !== undefined) throw tokenInvalidError('Duplicate tenant token header');
      found = raw;
    }
    if (found !== undefined) return found;
  }
  if (typeof req.get === 'function') {
    const val: unknown = req.get(headerName);
    if (val === undefined || val === null) return undefined;
    if (typeof val !== 'string') throw tokenInvalidError('Malformed tenant token header');
    return val;
  }
  return undefined;
}

export function trustSigned<const TSource extends string = 'signed'>(
  verifier: TenantVerifier,
  options?: TrustSignedOptions<TSource>
): NamedSelector<TSource> {
  const headerName = (options?.header ?? 'x-tenant-token').toLowerCase();
  if (!isHttpToken(headerName)) throw configError('trustSigned() requires a valid HTTP header name.');
  const mode = options?.mode ?? 'load';
  const modeValue: string = mode;
  if (modeValue !== 'load' && modeValue !== 'claims') {
    throw configError('trustSigned() mode must be "load" or "claims".');
  }
  const name = (options?.name ?? 'signed') as TSource;
  if (!isSource(name)) throw configError('trustSigned() name must be a valid identifier.');

  const selector: NamedSelector<TSource> = Object.freeze({
    name,
    select(req: TenantRequest) {
      const token = readTokenHeader(req, headerName);
      if (token === undefined) return undefined;
      if (ENCODER.encode(token).byteLength > verifier.maxTokenBytes) {
        throw tokenInvalidError('Tenant propagation token exceeds maximum size');
      }
      if (token.split('.').length !== 4 || !token.startsWith('v1.')) {
        throw tokenInvalidError('Malformed tenant propagation token');
      }
      return makeRef(name, token);
    },
  });
  registerSelectorKind(selector, 'signed');
  registerSignedTrustHook(selector, {
    source: name,
    mode,
    verify: (token) => verifier.verify(token),
  });
  return selector;
}

export function packTenantEnvelope<K extends string = string>(
  tenant: Tenant<unknown, K>,
  actorId?: string
): TenantQueueEnvelope<K> {
  if (!isId(tenant.tenantId)) throw invalidRecordError('Invalid tenantId for queue envelope');
  const path = readPath<K>(tenant.path);
  if (path === undefined) throw invalidRecordError('Invalid path for queue envelope');
  if (actorId !== undefined && !isId(actorId)) throw invalidRecordError('Invalid actorId for queue envelope');
  return Object.freeze({
    v: 1,
    tenantId: tenant.tenantId,
    path,
    ...(tenant.version === undefined ? {} : { version: tenant.version }),
    ...(tenant.region === undefined ? {} : { region: tenant.region }),
    ...(tenant.cell === undefined ? {} : { cell: tenant.cell }),
    ...(actorId === undefined ? {} : { actorId }),
  });
}

export function unpackTenantEnvelope<K extends string = string>(raw: unknown): TenantQueueEnvelope<K> {
  if (!isRecord(raw) || raw.v !== 1) throw invalidRecordError('Invalid tenant queue envelope');
  if (!isId(raw.tenantId)) throw invalidRecordError('Invalid tenantId in queue envelope');
  const path = readPath<K>(raw.path);
  if (path === undefined) throw invalidRecordError('Invalid path in queue envelope');
  if (raw.version !== undefined && !isVersion(raw.version)) {
    throw invalidRecordError('Invalid version in queue envelope');
  }
  if (raw.region !== undefined && !isRegionOrCell(raw.region)) {
    throw invalidRecordError('Invalid region in queue envelope');
  }
  if (raw.cell !== undefined && !isRegionOrCell(raw.cell)) {
    throw invalidRecordError('Invalid cell in queue envelope');
  }
  if (raw.actorId !== undefined && !isId(raw.actorId)) {
    throw invalidRecordError('Invalid actorId in queue envelope');
  }
  return Object.freeze({
    v: 1,
    tenantId: raw.tenantId,
    path,
    ...(raw.version === undefined ? {} : { version: raw.version }),
    ...(raw.region === undefined ? {} : { region: raw.region }),
    ...(raw.cell === undefined ? {} : { cell: raw.cell }),
    ...(raw.actorId === undefined ? {} : { actorId: raw.actorId }),
  });
}
