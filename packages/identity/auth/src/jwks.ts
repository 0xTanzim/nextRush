import type { Context } from '@nextrush/types';
import { freezeStringList, normalizeAuthContext, sanitizeClaims } from './context.js';
import {
  authConfigError,
  authInvalidCredentialsError,
  authProviderFailedError,
} from './errors.js';
import type {
  AuthenticatedAuthContext,
  AuthProvider,
  AuthResolution,
  Principal,
  ScopedGrant,
  TenantScope,
} from './types.js';

export type JwksAlgorithm = 'RS256' | 'ES256' | 'EdDSA';

export interface JwksKey {
  readonly kty: string;
  readonly kid?: string;
  readonly use?: string;
  readonly key_ops?: readonly string[];
  readonly alg?: string;
  readonly crv?: string;
  readonly n?: string;
  readonly e?: string;
  readonly x?: string;
  readonly y?: string;
  readonly [key: string]: unknown;
}

export interface JwksDocument {
  readonly keys: readonly JwksKey[];
}

export interface JwtHeader {
  readonly alg: JwksAlgorithm;
  readonly kid?: string;
  readonly typ?: string;
  readonly crit?: readonly string[];
  readonly [key: string]: unknown;
}

export interface JwksVerifyResult {
  readonly header: JwtHeader;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly kid?: string;
}

export interface JwksClaimMapping {
  readonly principal: Partial<Principal> & { readonly id: string };
  readonly roles?: readonly string[];
  readonly permissions?: readonly string[];
  readonly grants?: readonly ScopedGrant[];
  readonly scope?: TenantScope;
  readonly sessionId?: string;
  readonly claims?: Readonly<Record<string, unknown>>;
}

export type JwksClaimMapper = (
  payload: Readonly<Record<string, unknown>>,
  providerName: string
) => JwksClaimMapping;

export interface JwksVerifierOptions {
  readonly jwksUri: string;
  readonly issuer?: string | readonly string[];
  readonly audience?: string | readonly string[];
  readonly algorithms?: readonly JwksAlgorithm[];
  readonly expectedTokenUse?: string;
  readonly understoodCritHeaders?: readonly string[];
  readonly requireExp?: boolean;
  readonly clockSkewSeconds?: number;
  readonly maxTokenAgeMs?: number;
  readonly ttlMs?: number;
  readonly maxKeys?: number;
  readonly timeoutMs?: number;
  readonly minRefreshIntervalMs?: number;
  readonly clock?: () => number;
  readonly fetch?: typeof globalThis.fetch;
}

export interface JwksVerifier {
  verify(token: string, signal?: AbortSignal): Promise<JwksVerifyResult>;
  clearCache(): void;
}

export interface JwksAuthProviderOptions extends JwksVerifierOptions {
  readonly name?: string;
  readonly mapClaims?: JwksClaimMapper;
}

const SUPPORTED_ALGS = new Set<string>(['RS256', 'ES256', 'EdDSA']);
const RESERVED_JOSE_PARAMS = new Set<string>([
  'alg',
  'kid',
  'typ',
  'crit',
  'jku',
  'jwk',
  'x5u',
  'x5c',
  'x5t',
  'x5t#S256',
  'cty',
]);
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;
const DEFAULT_MAX_JWKS_RESPONSE_BYTES = 256 * 1024;
const DEFAULT_MAX_JWKS_KEYS = 64;
const decoder = new TextDecoder('utf-8', { fatal: true });

async function readBoundedResponseJson(response: Response, maxBytes: number): Promise<unknown> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null) {
    const parsedLength = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw authProviderFailedError('JWKS response exceeds maximum allowed size', { status: 503 });
    }
  }
  const reader = response.body?.getReader();
  let text: string;
  if (reader !== undefined) {
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const step = await reader.read();
        if (step.done) break;
        total += step.value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw authProviderFailedError('JWKS response exceeds maximum allowed size', { status: 503 });
        }
        chunks.push(step.value);
      }
    } finally {
      reader.releaseLock();
    }
    const combined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    text = decoder.decode(combined);
  } else {
    text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw authProviderFailedError('JWKS response exceeds maximum allowed size', { status: 503 });
    }
  }
  return JSON.parse(text) as unknown;
}

interface CachedKeyEntry {
  readonly key: CryptoKey;
  readonly fingerprint: string;
}

function fingerprintJwk(jwk: JwksKey): string {
  const keys = Object.keys(jwk).sort();
  return JSON.stringify(jwk, keys);
}

function assertFiniteNumber(
  name: string,
  value: number,
  options: { readonly min: number; readonly exclusiveMin?: boolean; readonly integer?: boolean }
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw authConfigError(`${name} must be a finite number`);
  }
  if (options.integer && !Number.isInteger(value)) {
    throw authConfigError(`${name} must be an integer`);
  }
  if (options.exclusiveMin ? value <= options.min : value < options.min) {
    const cmp = options.exclusiveMin ? '>' : '>=';
    throw authConfigError(`${name} must be ${cmp} ${String(options.min)}`);
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === null || proto === Object.prototype;
}

function decodeBase64Url(segment: string): Uint8Array {
  if (!BASE64URL_PATTERN.test(segment) || segment.length % 4 === 1) {
    throw authInvalidCredentialsError('Malformed base64url segment in JWT');
  }
  const padded = segment.replaceAll('-', '+').replaceAll('_', '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function parseJsonObject(bytes: Uint8Array, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(bytes));
  } catch (cause) {
    throw authInvalidCredentialsError(`Invalid JSON in JWT ${label}`, { cause });
  }
  if (!isPlainObject(parsed)) {
    throw authInvalidCredentialsError(`JWT ${label} must be a JSON object`);
  }
  return parsed;
}

function toStringSet(value: string | readonly string[] | undefined): ReadonlySet<string> | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return new Set([value]);
  return new Set(value);
}

function isKeyCompatibleWithAlg(jwk: JwksKey, alg: JwksAlgorithm): boolean {
  if (jwk.use !== undefined && jwk.use !== 'sig') return false;
  if (jwk.key_ops !== undefined) {
    if (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes('verify')) return false;
  }
  if (jwk.alg !== undefined && jwk.alg !== alg) return false;
  if (alg === 'RS256') return jwk.kty === 'RSA';
  if (alg === 'ES256') return jwk.kty === 'EC' && jwk.crv === 'P-256';
  return jwk.kty === 'OKP' && jwk.crv === 'Ed25519';
}

function importAlgorithm(alg: JwksAlgorithm): RsaHashedImportParams | EcKeyImportParams | Algorithm {
  if (alg === 'RS256') return { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  if (alg === 'ES256') return { name: 'ECDSA', namedCurve: 'P-256' };
  return { name: 'Ed25519' };
}

function verifyAlgorithm(alg: JwksAlgorithm): Algorithm | EcdsaParams {
  if (alg === 'RS256') return { name: 'RSASSA-PKCS1-v1_5' };
  if (alg === 'ES256') return { name: 'ECDSA', hash: 'SHA-256' };
  return { name: 'Ed25519' };
}

function validateCritHeader(
  header: Record<string, unknown>,
  understood: ReadonlySet<string>
): void {
  if (!Object.hasOwn(header, 'crit') || header.crit === undefined) return;
  const crit = header.crit;
  if (!Array.isArray(crit) || crit.length === 0) {
    throw authInvalidCredentialsError('JWT crit header must be a non-empty array');
  }
  const seen = new Set<string>();
  for (const item of crit) {
    const entry: unknown = item;
    if (typeof entry !== 'string' || entry.length === 0 || seen.has(entry)) {
      throw authInvalidCredentialsError('JWT crit header contains an invalid or duplicate entry');
    }
    if (RESERVED_JOSE_PARAMS.has(entry)) {
      throw authInvalidCredentialsError(`JWT crit header must not include reserved parameter "${entry}"`);
    }
    seen.add(entry);
    if (!Object.hasOwn(header, entry) || !understood.has(entry)) {
      throw authInvalidCredentialsError(`Unsupported critical JWT header parameter: "${entry}"`);
    }
  }
}

function readFiniteClock(clock: () => number): number {
  const nowMs = clock();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw authInvalidCredentialsError('Invalid verifier clock timestamp');
  }
  return nowMs;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw authInvalidCredentialsError('JWT verification aborted', { cause: signal.reason });
  }
}

async function awaitWithAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise;
  throwIfAborted(signal);
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(authInvalidCredentialsError('JWT verification aborted', { cause: signal.reason }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(
          err instanceof Error
            ? err
            : authInvalidCredentialsError('JWT verification failed', { cause: err })
        );
      }
    );
  });
}

function assertClaimsValid(
  payload: Record<string, unknown>,
  options: {
    readonly allowedIssuers?: ReadonlySet<string>;
    readonly allowedAudiences?: ReadonlySet<string>;
    readonly expectedTokenUse?: string;
    readonly requireExp: boolean;
    readonly clockSkewSeconds: number;
    readonly maxTokenAgeMs?: number;
    readonly nowMs: number;
  }
): void {
  if (typeof options.nowMs !== 'number' || !Number.isFinite(options.nowMs)) {
    throw authInvalidCredentialsError('Invalid verifier clock timestamp');
  }
  const nowSec = options.nowMs / 1000;
  const skew = options.clockSkewSeconds;

  if (options.expectedTokenUse !== undefined) {
    if (payload.token_use !== options.expectedTokenUse) {
      const actualUse =
        payload.token_use === undefined
          ? 'missing'
          : typeof payload.token_use === 'string'
            ? payload.token_use
            : typeof payload.token_use;
      throw authInvalidCredentialsError(
        `Unexpected token_use "${actualUse}", expected "${options.expectedTokenUse}"`
      );
    }
    if (options.expectedTokenUse === 'access' && Object.hasOwn(payload, 'nonce') && payload.nonce !== undefined) {
      throw authInvalidCredentialsError('ID token with nonce claim rejected where access token is required');
    }
  }

  if (options.allowedIssuers !== undefined) {
    if (typeof payload.iss !== 'string' || !options.allowedIssuers.has(payload.iss)) {
      throw authInvalidCredentialsError('JWT issuer does not match allowed issuers');
    }
  }

  if (options.allowedAudiences !== undefined) {
    const allowedAuds = options.allowedAudiences;
    const aud = payload.aud;
    const matched =
      typeof aud === 'string'
        ? allowedAuds.has(aud)
        : Array.isArray(aud) &&
          aud.some((entry) => typeof entry === 'string' && allowedAuds.has(entry));
    if (!matched) {
      throw authInvalidCredentialsError('JWT audience does not match allowed audiences');
    }
  }

  const exp = payload.exp;
  if (exp === undefined) {
    if (options.requireExp) {
      throw authInvalidCredentialsError('JWT is missing required exp claim');
    }
  } else if (typeof exp !== 'number' || !Number.isFinite(exp)) {
    throw authInvalidCredentialsError('JWT exp claim must be a finite number');
  } else if (nowSec >= exp + skew) {
    throw authInvalidCredentialsError('JWT has expired');
  }

  const nbf = payload.nbf;
  if (nbf !== undefined) {
    if (typeof nbf !== 'number' || !Number.isFinite(nbf)) {
      throw authInvalidCredentialsError('JWT nbf claim must be a finite number');
    }
    if (nowSec + skew < nbf) {
      throw authInvalidCredentialsError('JWT is not yet valid');
    }
  }

  const iat = payload.iat;
  if (iat !== undefined) {
    if (typeof iat !== 'number' || !Number.isFinite(iat)) {
      throw authInvalidCredentialsError('JWT iat claim must be a finite number');
    }
    if (iat > nowSec + skew) {
      throw authInvalidCredentialsError('JWT iat claim is in the future');
    }
  }

  if (options.maxTokenAgeMs !== undefined) {
    if (typeof iat !== 'number') {
      throw authInvalidCredentialsError('JWT is missing required finite iat claim for maxTokenAgeMs');
    }
    if (options.nowMs - iat * 1000 > options.maxTokenAgeMs + skew * 1000) {
      throw authInvalidCredentialsError('JWT age exceeds maxTokenAgeMs');
    }
  }
}

export function createJwksVerifier(options: JwksVerifierOptions): JwksVerifier {
  if (typeof options.jwksUri !== 'string' || options.jwksUri.length === 0) {
    throw authConfigError('createJwksVerifier() requires a non-empty jwksUri');
  }
  const algorithms = options.algorithms ?? (['RS256', 'ES256', 'EdDSA'] as const);
  if (algorithms.length === 0) {
    throw authConfigError('createJwksVerifier() requires at least one algorithm');
  }
  const allowedAlgs = new Set<string>();
  for (const alg of algorithms) {
    if (!SUPPORTED_ALGS.has(alg)) {
      throw authConfigError(`createJwksVerifier(): unsupported algorithm "${alg}"`);
    }
    allowedAlgs.add(alg);
  }

  const jwksUri = options.jwksUri;
  const allowedIssuers = toStringSet(options.issuer);
  const allowedAudiences = toStringSet(options.audience);
  const expectedTokenUse = options.expectedTokenUse;
  const understoodCrit = new Set<string>(options.understoodCritHeaders ?? []);
  const requireExp = options.requireExp !== false;
  const clockSkewSeconds = assertFiniteNumber('clockSkewSeconds', options.clockSkewSeconds ?? 0, {
    min: 0,
  });
  const maxTokenAgeMs =
    options.maxTokenAgeMs !== undefined
      ? assertFiniteNumber('maxTokenAgeMs', options.maxTokenAgeMs, { min: 0 })
      : undefined;
  const ttlMs = assertFiniteNumber('ttlMs', options.ttlMs ?? 300_000, { min: 0 });
  const maxKeys = assertFiniteNumber('maxKeys', options.maxKeys ?? 64, {
    min: 1,
    integer: true,
  });
  const timeoutMs = assertFiniteNumber('timeoutMs', options.timeoutMs ?? 5_000, {
    min: 0,
    exclusiveMin: true,
  });
  const minRefreshIntervalMs = assertFiniteNumber(
    'minRefreshIntervalMs',
    options.minRefreshIntervalMs ?? 30_000,
    { min: 0 }
  );
  const clock = options.clock ?? Date.now;
  const fetchImpl = options.fetch ?? globalThis.fetch;

  const keyCache = new Map<string, CachedKeyEntry>();
  let snapshotKeys: JwksKey[] = [];
  let hasLoadedSnapshot = false;
  let cacheGeneration = 0;
  let cacheExpiresAt = 0;
  let lastRefreshAttemptAt = -Infinity;
  let inFlight: Promise<void> | undefined;

  const setCacheEntry = (cacheKey: string, entry: CachedKeyEntry): void => {
    if (keyCache.has(cacheKey)) {
      keyCache.delete(cacheKey);
    } else if (keyCache.size >= maxKeys) {
      const oldest = keyCache.keys().next();
      if (!oldest.done) {
        keyCache.delete(oldest.value);
      }
    }
    keyCache.set(cacheKey, entry);
  };

  const getCachedKey = (cacheKey: string): CachedKeyEntry | undefined => {
    const hit = keyCache.get(cacheKey);
    if (hit === undefined) return undefined;
    // Refresh insertion order for true LRU eviction.
    keyCache.delete(cacheKey);
    keyCache.set(cacheKey, hit);
    return hit;
  };

  const fetchJwks = async (fetchGen: number): Promise<void> => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
    let doc: unknown;
    try {
      let response: Response;
      try {
        response = await fetchImpl(jwksUri, {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: controller.signal,
        });
      } catch (cause) {
        throw authProviderFailedError('Failed to fetch JWKS document', { status: 503, cause });
      }

      if (!response.ok) {
        throw authProviderFailedError(`JWKS endpoint returned HTTP ${String(response.status)}`, {
          status: 503,
        });
      }

      try {
        doc = await readBoundedResponseJson(response, DEFAULT_MAX_JWKS_RESPONSE_BYTES);
      } catch (cause) {
        if (cause instanceof Error && 'status' in cause && (cause as { status?: unknown }).status === 503) {
          throw cause;
        }
        throw authProviderFailedError('Failed to parse JWKS JSON response', { status: 503, cause });
      }
    } finally {
      clearTimeout(timer);
    }
    if (!isPlainObject(doc) || !Array.isArray(doc.keys)) {
      throw authProviderFailedError('JWKS response must be an object with a keys array', {
        status: 503,
      });
    }
    const maxSnapshotKeys = Math.max(maxKeys, DEFAULT_MAX_JWKS_KEYS);
    if (doc.keys.length > maxSnapshotKeys) {
      throw authProviderFailedError(
        `JWKS response contains ${String(doc.keys.length)} keys, exceeding maximum snapshot size (${String(maxSnapshotKeys)})`,
        { status: 503 }
      );
    }

    const nextKeys: JwksKey[] = [];
    const activeFingerprints = new Set<string>();
    for (const item of doc.keys) {
      const candidate: unknown = item;
      if (isPlainObject(candidate) && typeof candidate.kty === 'string') {
        const jwk = candidate as JwksKey;
        nextKeys.push(jwk);
        activeFingerprints.add(fingerprintJwk(jwk));
      }
    }
    const now = readFiniteClock(clock);
    if (fetchGen !== cacheGeneration) {
      return;
    }
    snapshotKeys = nextKeys;
    hasLoadedSnapshot = true;
    for (const [cacheKey, entry] of keyCache) {
      if (!activeFingerprints.has(entry.fingerprint)) {
        keyCache.delete(cacheKey);
      }
    }
    cacheExpiresAt = now + ttlMs;
  };

  const ensureLoaded = async (forceRefresh: boolean): Promise<void> => {
    const now = readFiniteClock(clock);
    if (!forceRefresh && hasLoadedSnapshot && now < cacheExpiresAt) {
      return;
    }
    if (inFlight !== undefined) {
      await inFlight;
      return;
    }
    if (forceRefresh && hasLoadedSnapshot && now - lastRefreshAttemptAt < minRefreshIntervalMs) {
      return;
    }
    lastRefreshAttemptAt = now;
    const fetchGen = cacheGeneration;
    const currentFetch = fetchJwks(fetchGen).finally(() => {
      if (inFlight === currentFetch) {
        inFlight = undefined;
      }
    });
    inFlight = currentFetch;
    await currentFetch;
  };

  const importAndCache = async (
    jwk: JwksKey,
    alg: JwksAlgorithm,
    fingerprint: string
  ): Promise<CryptoKey | undefined> => {
    const cacheKey = `${alg}\0${jwk.kid ?? ''}\0${fingerprint}`;
    const cached = getCachedKey(cacheKey);
    if (cached !== undefined) {
      return cached.key;
    }
    let key: CryptoKey;
    try {
      key = await crypto.subtle.importKey('jwk', jwk as JsonWebKey, importAlgorithm(alg), false, [
        'verify',
      ]);
    } catch {
      return undefined;
    }
    setCacheEntry(cacheKey, { key, fingerprint });
    return key;
  };

  const resolveCandidates = async (
    kid: string | undefined,
    alg: JwksAlgorithm,
    signal: AbortSignal | undefined
  ): Promise<{ readonly key: CryptoKey; readonly jwk: JwksKey }[]> => {
    await awaitWithAbort(ensureLoaded(false), signal);
    throwIfAborted(signal);

    const pick = (): JwksKey[] => {
      if (kid !== undefined) {
        return snapshotKeys.filter((k) => k.kid === kid);
      }
      return snapshotKeys.filter((k) => isKeyCompatibleWithAlg(k, alg));
    };

    let candidates = pick();
    if (candidates.length === 0 && kid !== undefined) {
      await awaitWithAbort(ensureLoaded(true), signal);
      throwIfAborted(signal);
      candidates = pick();
    }

    if (candidates.length === 0) {
      throw authInvalidCredentialsError(
        kid !== undefined ? `No JWKS key found for kid "${kid}"` : 'No compatible JWKS key found'
      );
    }

    const compatible = candidates.filter((jwk) => isKeyCompatibleWithAlg(jwk, alg));
    if (compatible.length === 0) {
      throw authInvalidCredentialsError('Matching JWKS key is incompatible with JWT header/usage');
    }

    const out: { readonly key: CryptoKey; readonly jwk: JwksKey }[] = [];
    for (const jwk of compatible) {
      const fingerprint = fingerprintJwk(jwk);
      const key = await importAndCache(jwk, alg, fingerprint);
      if (key !== undefined) {
        out.push({ key, jwk });
      }
    }
    if (out.length === 0) {
      throw authInvalidCredentialsError('Failed to import any compatible JWK verification key');
    }
    return out;
  };

  return {
    clearCache(): void {
      cacheGeneration++;
      keyCache.clear();
      snapshotKeys = [];
      hasLoadedSnapshot = false;
      cacheExpiresAt = 0;
      lastRefreshAttemptAt = -Infinity;
      inFlight = undefined;
    },

    async verify(token: string, signal?: AbortSignal): Promise<JwksVerifyResult> {
      throwIfAborted(signal);
      if (typeof token !== 'string' || token.length === 0) {
        throw authInvalidCredentialsError('Missing JWT token');
      }
      const parts = token.split('.');
      if (parts.length !== 3) {
        throw authInvalidCredentialsError('JWT must contain exactly three dot-separated segments');
      }
      const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string];
      if (encodedHeader.length === 0 || encodedPayload.length === 0 || encodedSignature.length === 0) {
        throw authInvalidCredentialsError('JWT segments must be non-empty');
      }

      const rawHeader = parseJsonObject(decodeBase64Url(encodedHeader), 'header');
      const alg = rawHeader.alg;
      if (typeof alg !== 'string' || !allowedAlgs.has(alg)) {
        const algLabel = typeof alg === 'string' ? alg : typeof alg;
        throw authInvalidCredentialsError(`Disallowed JWT algorithm: "${algLabel}"`);
      }
      const typedAlg = alg as JwksAlgorithm;
      validateCritHeader(rawHeader, understoodCrit);

      const kid = rawHeader.kid;
      if (kid !== undefined && (typeof kid !== 'string' || kid.length === 0)) {
        throw authInvalidCredentialsError('JWT kid header must be a non-empty string');
      }

      const signatureBytes = decodeBase64Url(encodedSignature);
      if ((typedAlg === 'ES256' || typedAlg === 'EdDSA') && signatureBytes.byteLength !== 64) {
        throw authInvalidCredentialsError(`Invalid ${typedAlg} signature length`);
      }

      const candidates = await resolveCandidates(kid, typedAlg, signal);
      throwIfAborted(signal);
      const signingInput = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
      const verifyParams = verifyAlgorithm(typedAlg);

      let verified = false;
      for (const candidate of candidates) {
        throwIfAborted(signal);
        try {
          if (
            await awaitWithAbort(
              crypto.subtle.verify(
                verifyParams,
                candidate.key,
                signatureBytes as BufferSource,
                signingInput
              ),
              signal
            )
          ) {
            verified = true;
            break;
          }
        } catch {
          throwIfAborted(signal);
          verified = false;
        }
      }
      if (!verified) {
        throw authInvalidCredentialsError('JWT signature verification failed');
      }

      const payload = parseJsonObject(decodeBase64Url(encodedPayload), 'payload');
      assertClaimsValid(payload, {
        allowedIssuers,
        allowedAudiences,
        expectedTokenUse,
        requireExp,
        clockSkewSeconds,
        maxTokenAgeMs,
        nowMs: readFiniteClock(clock),
      });

      const frozenHeader = sanitizeClaims(rawHeader) as JwtHeader;
      const frozenPayload = sanitizeClaims(payload);
      return {
        header: frozenHeader,
        payload: frozenPayload,
        ...(kid !== undefined ? { kid } : {}),
      };
    },
  };
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const rawItem of value) {
    const item: unknown = rawItem;
    if (typeof item === 'string' && item.length > 0) out.push(item);
  }
  return out;
}

function splitScopeString(value: unknown): string[] {
  if (typeof value !== 'string' || value.trim().length === 0) return [];
  return value.trim().split(/\s+/);
}

function requireSub(payload: Readonly<Record<string, unknown>>): string {
  const sub = payload.sub;
  if (typeof sub !== 'string' || sub.length === 0) {
    throw authInvalidCredentialsError('JWT is missing required sub claim');
  }
  return sub;
}

function readFirstString(
  payload: Readonly<Record<string, unknown>>,
  keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

export interface JwksScopeClaimMapping {
  readonly claim: string;
  readonly kind: string;
}

function readOptionalScope(
  payload: Readonly<Record<string, unknown>>,
  tenantKeys: readonly string[],
  orgKeys: readonly string[],
  scopeClaims?: readonly JwksScopeClaimMapping[],
  allowOrgIdAsTenantId = false
): TenantScope | undefined {
  const tenant = readFirstString(payload, tenantKeys);
  const org = readFirstString(payload, orgKeys);
  const tenantId = tenant ?? (allowOrgIdAsTenantId ? org : undefined);
  if (tenantId === undefined) return undefined;
  const path: { readonly kind: string; readonly id: string }[] = [];
  if (scopeClaims !== undefined && scopeClaims.length > 0) {
    for (const mapping of scopeClaims) {
      const val = readFirstString(payload, [mapping.claim]);
      if (val !== undefined) path.push({ kind: mapping.kind, id: val });
    }
  } else if (org !== undefined && tenant !== undefined) {
    path.push({ kind: 'org', id: org });
  }
  return path.length > 0 ? { tenantId, path } : { tenantId, path: [] };
}

function buildMappedAuthorityFields(
  roles: readonly string[],
  permissions: readonly string[],
  scope: TenantScope | undefined
) {
  if (scope !== undefined) {
    return {
      scope,
      grants: [
        {
          tenantId: scope.tenantId,
          path: scope.path ?? [],
          roles,
          permissions,
        },
      ],
    };
  }
  return { roles, permissions };
}

export function keycloakClaimMapper(
  options: {
    readonly clientId?: string;
    readonly scopeClaims?: readonly JwksScopeClaimMapping[];
    readonly allowOrgIdAsTenantId?: boolean;
  } = {}
): JwksClaimMapper {
  const clientId = options.clientId;
  return (payload, providerName) => {
    const id = requireSub(payload);
    const roles: string[] = [];
    const realmAccess = payload.realm_access;
    if (isPlainObject(realmAccess)) {
      roles.push(...readStringArray(realmAccess.roles));
    }
    if (clientId !== undefined && isPlainObject(payload.resource_access)) {
      const clientAccess = payload.resource_access[clientId];
      if (isPlainObject(clientAccess)) {
        roles.push(...readStringArray(clientAccess.roles));
      }
    }
    const permissions = splitScopeString(payload.scope);
    const scope = readOptionalScope(
      payload,
      ['tenant_id'],
      ['org_id'],
      options.scopeClaims,
      options.allowOrgIdAsTenantId
    );
    return {
      principal: {
        id,
        provider: providerName,
        ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
        ...(typeof payload.name === 'string'
          ? { name: payload.name }
          : typeof payload.preferred_username === 'string'
            ? { name: payload.preferred_username }
            : {}),
      },
      ...buildMappedAuthorityFields(roles, permissions, scope),
      ...(typeof payload.sid === 'string' ? { sessionId: payload.sid } : {}),
      claims: payload,
    };
  };
}

export function oktaClaimMapper(
  options: {
    readonly rolesClaim?: string;
    readonly permissionsClaim?: string;
    readonly scopeClaims?: readonly JwksScopeClaimMapping[];
    readonly allowOrgIdAsTenantId?: boolean;
  } = {}
): JwksClaimMapper {
  const rolesClaim = options.rolesClaim ?? 'groups';
  const permissionsClaim = options.permissionsClaim ?? 'scp';
  return (payload, providerName) => {
    const id = requireSub(payload);
    const roles = readStringArray(payload[rolesClaim]);
    const rawPerms = payload[permissionsClaim];
    const permissions = Array.isArray(rawPerms)
      ? readStringArray(rawPerms)
      : splitScopeString(rawPerms ?? payload.scope);
    const scope = readOptionalScope(
      payload,
      ['tenant_id'],
      ['org_id'],
      options.scopeClaims,
      options.allowOrgIdAsTenantId
    );
    return {
      principal: {
        id,
        provider: providerName,
        ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
        ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
      },
      ...buildMappedAuthorityFields(roles, permissions, scope),
      claims: payload,
    };
  };
}

export function auth0ClaimMapper(
  options: {
    readonly namespace?: string;
    readonly scopeClaims?: readonly JwksScopeClaimMapping[];
    readonly allowOrgIdAsTenantId?: boolean;
  } = {}
): JwksClaimMapper {
  const ns = options.namespace ?? '';
  return (payload, providerName) => {
    const id = requireSub(payload);
    const roles = readStringArray(payload[`${ns}roles`] ?? payload.roles);
    const permissions = [
      ...readStringArray(payload.permissions),
      ...splitScopeString(payload.scope),
    ];
    const scope = readOptionalScope(
      payload,
      [`${ns}tenant_id`, 'tenant_id'],
      [`${ns}org_id`, 'org_id'],
      options.scopeClaims,
      options.allowOrgIdAsTenantId
    );
    return {
      principal: {
        id,
        provider: providerName,
        ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
        ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
      },
      ...buildMappedAuthorityFields(roles, permissions, scope),
      claims: payload,
    };
  };
}

export function clerkClaimMapper(
  options: {
    readonly scopeClaims?: readonly JwksScopeClaimMapping[];
    readonly allowOrgIdAsTenantId?: boolean;
  } = {}
): JwksClaimMapper {
  return (payload, providerName) => {
    const id = requireSub(payload);
    const roles: string[] = [];
    if (typeof payload.org_role === 'string' && payload.org_role.length > 0) {
      roles.push(payload.org_role);
    }
    roles.push(...readStringArray(payload.roles));
    const permissions = [
      ...readStringArray(payload.org_permissions),
      ...readStringArray(payload.permissions),
    ];
    const scope = readOptionalScope(
      payload,
      ['tenant_id'],
      ['org_id'],
      options.scopeClaims,
      options.allowOrgIdAsTenantId
    );
    return {
      principal: {
        id,
        provider: providerName,
        ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
        ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
      },
      ...buildMappedAuthorityFields(roles, permissions, scope),
      ...(typeof payload.sid === 'string' ? { sessionId: payload.sid } : {}),
      claims: payload,
    };
  };
}

const defaultClaimMapper: JwksClaimMapper = (payload, providerName) => {
  const id = requireSub(payload);
  return {
    principal: {
      id,
      provider: providerName,
      ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
      ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
    },
    roles: readStringArray(payload.roles),
    permissions: [
      ...readStringArray(payload.permissions),
      ...splitScopeString(payload.scope),
    ],
    ...(typeof payload.sid === 'string' ? { sessionId: payload.sid } : {}),
    claims: payload,
  };
};

function extractBearerToken(headerValue: string | undefined): { present: boolean; token: string } {
  if (headerValue === undefined) return { present: false, token: '' };
  const match = /^Bearer(?:\s+(.*))?$/i.exec(headerValue.trim());
  if (match === null) return { present: false, token: '' };
  return { present: true, token: (match[1] ?? '').trim() };
}

export function jwksAuthProvider(options: JwksAuthProviderOptions): AuthProvider {
  const name = options.name ?? 'jwks';
  const verifier = createJwksVerifier(options);
  const mapClaims = options.mapClaims ?? defaultClaimMapper;

  return {
    name,
    async authenticate(ctx: Context, signal?: AbortSignal): Promise<AuthResolution> {
      const extracted = extractBearerToken(ctx.get('authorization'));
      if (!extracted.present) {
        return {
          status: 'abstain',
          provider: name,
          reason: 'No Bearer Authorization header present',
        };
      }
      if (extracted.token.length === 0) {
        return {
          status: 'unauthenticated',
          provider: name,
          code: 'AUTH_INVALID_CREDENTIALS',
          statusCode: 401,
          reason: 'Bearer token is empty',
        };
      }

      let verified: JwksVerifyResult;
      try {
        verified = await verifier.verify(extracted.token, signal);
      } catch (cause) {
        if (cause instanceof Error && 'status' in cause && (cause as { status?: unknown }).status === 401) {
          return {
            status: 'unauthenticated',
            provider: name,
            code: 'AUTH_INVALID_CREDENTIALS',
            statusCode: 401,
            reason: cause.message,
            cause,
          };
        }
        throw cause;
      }

      const mapped = mapClaims(verified.payload, name);
      const roles = freezeStringList(mapped.roles);
      const permissions = freezeStringList(mapped.permissions);
      const claims = sanitizeClaims(mapped.claims ?? verified.payload);
      const iat = verified.payload.iat;
      const exp = verified.payload.exp;

      const authCtx = normalizeAuthContext({
        status: 'authenticated',
        authenticated: true,
        provider: name,
        method: 'bearer',
        roles,
        permissions,
        authoritySource: 'token',
        principal: {
          ...mapped.principal,
          id: mapped.principal.id,
          provider: mapped.principal.provider ?? name,
          roles,
          permissions,
          claims,
        },
        ...(mapped.grants !== undefined ? { grants: mapped.grants } : {}),
        ...(mapped.scope !== undefined ? { scope: mapped.scope } : {}),
        ...(mapped.sessionId !== undefined ? { sessionId: mapped.sessionId } : {}),
        ...(typeof iat === 'number' && Number.isFinite(iat) ? { issuedAt: iat * 1000 } : {}),
        ...(typeof exp === 'number' && Number.isFinite(exp) ? { expiresAt: exp * 1000 } : {}),
        raw: verified.payload,
      }) as AuthenticatedAuthContext;

      return { status: 'authenticated', auth: authCtx };
    },
  };
}
