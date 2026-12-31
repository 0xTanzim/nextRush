import { describe, expect, it, vi } from 'vitest';
import {
  auth0ClaimMapper,
  clerkClaimMapper,
  createJwksVerifier,
  jwksAuthProvider,
  keycloakClaimMapper,
  oktaClaimMapper,
  type JwksDocument,
  type JwksKey,
} from '../jwks.js';
import { createMockContext } from './_helpers.js';

const encoder = new TextEncoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function encodeJson(value: unknown): string {
  return base64UrlEncode(encoder.encode(JSON.stringify(value)));
}

async function generateRsaKeyPair(kid: string) {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JwksKey;
  return {
    privateKey: pair.privateKey,
    publicJwk: { ...publicJwk, kid, use: 'sig', alg: 'RS256' },
  };
}

async function generateEcKeyPair(kid: string) {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JwksKey;
  return {
    privateKey: pair.privateKey,
    publicJwk: { ...publicJwk, kid, use: 'sig', alg: 'ES256' },
  };
}

async function generateEdKeyPair(kid: string) {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JwksKey;
  return {
    privateKey: pair.privateKey,
    publicJwk: { ...publicJwk, kid, use: 'sig', alg: 'EdDSA' },
  };
}

async function signJwt(
  alg: 'RS256' | 'ES256' | 'EdDSA',
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  headerOverrides: Record<string, unknown> = {}
): Promise<string> {
  const header = { alg, typ: 'JWT', ...headerOverrides };
  const signingInput = `${encodeJson(header)}.${encodeJson(payload)}`;
  const data = encoder.encode(signingInput);
  const params =
    alg === 'RS256'
      ? { name: 'RSASSA-PKCS1-v1_5' }
      : alg === 'ES256'
        ? { name: 'ECDSA', hash: 'SHA-256' }
        : { name: 'Ed25519' };
  const sig = new Uint8Array(await crypto.subtle.sign(params, privateKey, data));
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

async function signHs256(secret: string, payload: Record<string, unknown>, kid: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signingInput = `${encodeJson({ alg: 'HS256', typ: 'JWT', kid })}.${encodeJson(payload)}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput)));
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

function makeJwksFetch(keys: readonly JwksKey[]) {
  return vi.fn(async () => {
    const doc: JwksDocument = { keys };
    return new Response(JSON.stringify(doc), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
}

describe('jwks pure Web Crypto verification', () => {
  it('verifies RS256, ES256, and EdDSA tokens signed with real generated keys', async () => {
    const nowSec = 1_700_000_000;
    const rsa = await generateRsaKeyPair('rsa-1');
    const ec = await generateEcKeyPair('ec-1');
    const ed = await generateEdKeyPair('ed-1');
    const fetchMock = makeJwksFetch([rsa.publicJwk, ec.publicJwk, ed.publicJwk]);

    const verifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/.well-known/jwks.json',
      issuer: 'https://idp.example.com/',
      audience: 'https://api.example.com',
      clock: () => nowSec * 1000,
      fetch: fetchMock,
    });

    const basePayload = {
      sub: 'user-42',
      iss: 'https://idp.example.com/',
      aud: 'https://api.example.com',
      iat: nowSec - 10,
      exp: nowSec + 300,
    };

    const rsToken = await signJwt('RS256', rsa.privateKey, basePayload, { kid: 'rsa-1' });
    const esToken = await signJwt('ES256', ec.privateKey, basePayload, { kid: 'ec-1' });
    const edToken = await signJwt('EdDSA', ed.privateKey, basePayload, { kid: 'ed-1' });

    const r1 = await verifier.verify(rsToken);
    const r2 = await verifier.verify(esToken);
    const r3 = await verifier.verify(edToken);

    expect(r1.header.alg).toBe('RS256');
    expect(r2.header.alg).toBe('ES256');
    expect(r3.header.alg).toBe('EdDSA');
    expect(r1.payload.sub).toBe('user-42');
    expect(r2.payload.sub).toBe('user-42');
    expect(r3.payload.sub).toBe('user-42');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects alg=none, HS256 key confusion, unsupported crit headers, and invalid token_use/nonce', async () => {
    const nowSec = 1_700_000_000;
    const rsa = await generateRsaKeyPair('rsa-sec');
    const fetchMock = makeJwksFetch([rsa.publicJwk]);

    const verifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/.well-known/jwks.json',
      issuer: 'https://idp.example.com/',
      audience: 'api',
      expectedTokenUse: 'access',
      clock: () => nowSec * 1000,
      fetch: fetchMock,
    });

    const basePayload = {
      sub: 'attacker',
      iss: 'https://idp.example.com/',
      aud: 'api',
      exp: nowSec + 300,
    };

    const noneToken = `${encodeJson({ alg: 'none', typ: 'JWT' })}.${encodeJson(basePayload)}.`;
    await expect(verifier.verify(noneToken)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    const hsToken = await signHs256(JSON.stringify(rsa.publicJwk), basePayload, 'rsa-sec');
    await expect(verifier.verify(hsToken)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    const critToken = await signJwt('RS256', rsa.privateKey, basePayload, {
      kid: 'rsa-sec',
      crit: ['exp', 'https://example.com/unsupported'],
      'https://example.com/unsupported': true,
    });
    await expect(verifier.verify(critToken)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    const idUseToken = await signJwt(
      'RS256',
      rsa.privateKey,
      { ...basePayload, token_use: 'id' },
      { kid: 'rsa-sec' }
    );
    await expect(verifier.verify(idUseToken)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    const nonceToken = await signJwt(
      'RS256',
      rsa.privateKey,
      { ...basePayload, token_use: 'access', nonce: 'abc123' },
      { kid: 'rsa-sec' }
    );
    await expect(verifier.verify(nonceToken)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });
  });

  it('enforces issuer, string/array audience, exp, nbf, maxTokenAgeMs, and clockSkewSeconds', async () => {
    const nowSec = 1_700_000_000;
    const ec = await generateEcKeyPair('ec-claims');
    const fetchMock = makeJwksFetch([ec.publicJwk]);

    const verifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      issuer: 'https://idp.example.com',
      audience: ['api-a', 'api-b'],
      clockSkewSeconds: 30,
      maxTokenAgeMs: 60_000,
      clock: () => nowSec * 1000,
      fetch: fetchMock,
    });

    const validBase = {
      sub: 'u1',
      iss: 'https://idp.example.com',
      aud: ['other', 'api-b'],
      iat: nowSec - 20,
      nbf: nowSec - 10,
      exp: nowSec + 100,
    };

    expect((await verifier.verify(await signJwt('ES256', ec.privateKey, validBase, { kid: 'ec-claims' }))).payload.sub).toBe('u1');

    // Wrong issuer
    await expect(
      verifier.verify(await signJwt('ES256', ec.privateKey, { ...validBase, iss: 'https://evil.example.com' }, { kid: 'ec-claims' }))
    ).rejects.toMatchObject({ status: 401 });

    // Audience string mismatch and array mismatch
    await expect(
      verifier.verify(await signJwt('ES256', ec.privateKey, { ...validBase, aud: 'api-c' }, { kid: 'ec-claims' }))
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      verifier.verify(await signJwt('ES256', ec.privateKey, { ...validBase, aud: ['x', 'y'] }, { kid: 'ec-claims' }))
    ).rejects.toMatchObject({ status: 401 });

    // Expired outside clock skew vs accepted inside clock skew
    await expect(
      verifier.verify(await signJwt('ES256', ec.privateKey, { ...validBase, exp: nowSec - 31 }, { kid: 'ec-claims' }))
    ).rejects.toMatchObject({ status: 401 });
    expect(
      (await verifier.verify(await signJwt('ES256', ec.privateKey, { ...validBase, exp: nowSec - 15 }, { kid: 'ec-claims' }))).payload.sub
    ).toBe('u1');

    // Future nbf outside skew vs inside skew
    await expect(
      verifier.verify(await signJwt('ES256', ec.privateKey, { ...validBase, nbf: nowSec + 31 }, { kid: 'ec-claims' }))
    ).rejects.toMatchObject({ status: 401 });
    expect(
      (await verifier.verify(await signJwt('ES256', ec.privateKey, { ...validBase, nbf: nowSec + 20 }, { kid: 'ec-claims' }))).payload.sub
    ).toBe('u1');

    // Stale iat exceeding maxTokenAgeMs + skew
    await expect(
      verifier.verify(await signJwt('ES256', ec.privateKey, { ...validBase, iat: nowSec - 91 }, { kid: 'ec-claims' }))
    ).rejects.toMatchObject({ status: 401 });
  });

  it('rejects JWK use !== sig, key_ops mismatch, and jwk.alg mismatch', async () => {
    const nowSec = 1_700_000_000;
    const ec = await generateEcKeyPair('ec-meta');
    const payload = { sub: 'u1', exp: nowSec + 100 };
    const token = await signJwt('ES256', ec.privateKey, payload, { kid: 'ec-meta' });

    const encKey = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([{ ...ec.publicJwk, use: 'enc' }]),
    });
    await expect(encKey.verify(token)).rejects.toMatchObject({ status: 401 });

    const wrongOps = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([{ ...ec.publicJwk, key_ops: ['encrypt'] }]),
    });
    await expect(wrongOps.verify(token)).rejects.toMatchObject({ status: 401 });

    const wrongAlg = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([{ ...ec.publicJwk, alg: 'RS256' }]),
    });
    await expect(wrongAlg.verify(token)).rejects.toMatchObject({ status: 401 });
  });

  it('deduplicates 100 concurrent cold misses via single-flight and refreshes on unknown kid rotation', async () => {
    let nowMs = 1_700_000_000_000;
    const key1 = await generateEcKeyPair('kid-1');
    const key2 = await generateEcKeyPair('kid-2');

    let currentKeys: JwksKey[] = [key1.publicJwk];
    let fetchCalls = 0;
    const fetchMock = vi.fn(async () => {
      fetchCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ keys: currentKeys }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const verifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      ttlMs: 60_000,
      maxKeys: 2,
      clock: () => nowMs,
      fetch: fetchMock,
    });

    const tok1 = await signJwt('ES256', key1.privateKey, { sub: 'u1', exp: nowMs / 1000 + 300 }, { kid: 'kid-1' });
    const results = await Promise.all(Array.from({ length: 100 }, () => verifier.verify(tok1)));
    expect(results).toHaveLength(100);
    expect(fetchCalls).toBe(1);

    // Key rotation: unknown kid triggers refresh once cooldown has elapsed
    nowMs += 30_000;
    currentKeys = [key1.publicJwk, key2.publicJwk];
    const tok2 = await signJwt('ES256', key2.privateKey, { sub: 'u2', exp: nowMs / 1000 + 300 }, { kid: 'kid-2' });
    const rotated = await verifier.verify(tok2);
    expect(rotated.payload.sub).toBe('u2');
    expect(fetchCalls).toBe(2);

    // Still cached after rotation
    await verifier.verify(tok2);
    expect(fetchCalls).toBe(2);

    // TTL expiry triggers refresh
    nowMs += 61_000;
    await verifier.verify(tok2);
    expect(fetchCalls).toBe(3);
  });

  it('rate-limits unknown-kid refreshes with default 30s cooldown including failed fetches, and preserves valid CryptoKeys across refresh', async () => {
    let nowMs = 1_700_000_000_000;
    const key1 = await generateEcKeyPair('kid-keep');
    const key2 = await generateEcKeyPair('kid-new');
    let failRefresh = false;
    let fetchCalls = 0;

    const importSpy = vi.spyOn(crypto.subtle, 'importKey');
    const fetchMock = vi.fn(async () => {
      fetchCalls++;
      if (failRefresh) {
        return new Response('rate limited', { status: 429 });
      }
      // Return fresh JWK object instances on every fetch to simulate real JSON parsing.
      const keys =
        fetchCalls === 1
          ? [{ ...key1.publicJwk }]
          : [{ ...key1.publicJwk }, { ...key2.publicJwk }];
      return new Response(JSON.stringify({ keys }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    try {
      const verifier = createJwksVerifier({
        jwksUri: 'https://idp.example.com/jwks',
        ttlMs: 60_000,
        clock: () => nowMs,
        fetch: fetchMock,
      });

      const tok1 = await signJwt('ES256', key1.privateKey, { sub: 'u1', exp: nowMs / 1000 + 600 }, { kid: 'kid-keep' });
      const tokUnknown = await signJwt('ES256', key2.privateKey, { sub: 'u2', exp: nowMs / 1000 + 600 }, { kid: 'kid-missing' });

      expect((await verifier.verify(tok1)).payload.sub).toBe('u1');
      expect(fetchCalls).toBe(1);
      const importsAfterFirst = importSpy.mock.calls.length;

      // Immediate unknown-kid storm inside default 30s cooldown must NOT trigger extra fetches
      for (let i = 0; i < 5; i++) {
        await expect(verifier.verify(tokUnknown)).rejects.toMatchObject({ status: 401 });
      }
      expect(fetchCalls).toBe(1);

      // Failed refresh records attempt time BEFORE fetch so retries remain rate-limited inside cooldown
      nowMs += 30_001;
      failRefresh = true;
      await expect(verifier.verify(tokUnknown)).rejects.toMatchObject({ status: 503 });
      expect(fetchCalls).toBe(2);
      await expect(verifier.verify(tokUnknown)).rejects.toMatchObject({ status: 401 });
      expect(fetchCalls).toBe(2);

      // Successful refresh merges/preserves existing key1 CryptoKey without re-importing it
      nowMs += 30_001;
      failRefresh = false;
      await expect(verifier.verify(tokUnknown)).rejects.toMatchObject({ status: 401 });
      expect(fetchCalls).toBe(3);

      expect((await verifier.verify(tok1)).payload.sub).toBe('u1');
      expect(importSpy.mock.calls.length).toBe(importsAfterFirst);
    } finally {
      importSpy.mockRestore();
    }
  });

  it('rejects future iat and non-numeric iat even without maxTokenAgeMs', async () => {
    const nowSec = 1_700_000_000;
    const ec = await generateEcKeyPair('ec-iat');
    const verifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      clockSkewSeconds: 10,
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([ec.publicJwk]),
    });

    const futureIat = await signJwt(
      'ES256',
      ec.privateKey,
      { sub: 'u1', iat: nowSec + 11, exp: nowSec + 300 },
      { kid: 'ec-iat' }
    );
    await expect(verifier.verify(futureIat)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    const nonNumericIat = await signJwt(
      'ES256',
      ec.privateKey,
      { sub: 'u1', iat: 'not-a-number', exp: nowSec + 300 },
      { kid: 'ec-iat' }
    );
    await expect(verifier.verify(nonNumericIat)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });
  });

  it('validates numeric verifier options and throws authConfigError for NaN, Infinity, or out-of-range values', () => {
    const base = { jwksUri: 'https://idp.example.com/jwks' };
    expect(() => createJwksVerifier({ ...base, clockSkewSeconds: -1 })).toThrow(/clockSkewSeconds/);
    expect(() => createJwksVerifier({ ...base, clockSkewSeconds: Number.NaN })).toThrow(/clockSkewSeconds/);
    expect(() => createJwksVerifier({ ...base, maxKeys: 0 })).toThrow(/maxKeys/);
    expect(() => createJwksVerifier({ ...base, maxKeys: Number.POSITIVE_INFINITY })).toThrow(/maxKeys/);
    expect(() => createJwksVerifier({ ...base, maxKeys: 1.5 })).toThrow(/maxKeys/);
    expect(() => createJwksVerifier({ ...base, ttlMs: -10 })).toThrow(/ttlMs/);
    expect(() => createJwksVerifier({ ...base, timeoutMs: 0 })).toThrow(/timeoutMs/);
    expect(() => createJwksVerifier({ ...base, maxTokenAgeMs: Number.NaN })).toThrow(/maxTokenAgeMs/);
    expect(() => createJwksVerifier({ ...base, minRefreshIntervalMs: -5 })).toThrow(/minRefreshIntervalMs/);
  });

  it('rejects non-primitive alg objects with 401, sanitizes/deep-freezes header, enforces reserved crit and strict expectedTokenUse, and survives unimportable sibling JWKs', async () => {
    const nowSec = 1_700_000_000;
    const ec = await generateEcKeyPair('shared-kid');
    const badSibling: JwksKey = {
      kty: 'EC',
      crv: 'P-256',
      kid: 'shared-kid',
      use: 'sig',
      alg: 'ES256',
      x: '!!!not-valid-base64url!!!',
      y: '!!!not-valid-base64url!!!',
    };
    const verifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      expectedTokenUse: 'access',
      understoodCritHeaders: ['exp', 'kid', 'https://example.com/ext'],
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([badSibling, ec.publicJwk]),
    });

    // Non-primitive alg object must return 401 (never TypeError 500)
    const objAlgToken = `${encodeJson({ alg: { toString: 123, valueOf: 123 }, typ: 'JWT' })}.${encodeJson({ sub: 'x', exp: nowSec + 100 })}.AAAA`;
    await expect(verifier.verify(objAlgToken)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    // Reserved JOSE param in crit must be rejected even if listed in understoodCritHeaders
    const reservedCritToken = await signJwt(
      'ES256',
      ec.privateKey,
      { sub: 'u1', token_use: 'access', exp: nowSec + 100 },
      { kid: 'shared-kid', crit: ['kid'] }
    );
    await expect(verifier.verify(reservedCritToken)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    // Missing token_use when expectedTokenUse is explicitly configured must be rejected
    const missingTokenUse = await signJwt(
      'ES256',
      ec.privateKey,
      { sub: 'u1', exp: nowSec + 100 },
      { kid: 'shared-kid' }
    );
    await expect(verifier.verify(missingTokenUse)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    // Valid token succeeds despite unimportable sibling sharing kid, and header is sanitized + deep-frozen
    const rawHeaderWithNested = JSON.parse(
      '{"alg":"ES256","typ":"JWT","kid":"shared-kid","nested":{"a":1},"__proto__":{"polluted":true}}'
    ) as Record<string, unknown>;
    const headerSeg = encodeJson(rawHeaderWithNested);
    const payloadSeg = encodeJson({ sub: 'u1', token_use: 'access', exp: nowSec + 100 });
    const signingInput = `${headerSeg}.${payloadSeg}`;
    const sig = new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ec.privateKey, encoder.encode(signingInput))
    );
    const verified = await verifier.verify(`${signingInput}.${base64UrlEncode(sig)}`);
    expect(verified.payload.sub).toBe('u1');
    expect(Object.isFrozen(verified.header)).toBe(true);
    expect(Object.isFrozen(verified.header.nested)).toBe(true);
    expect(Object.hasOwn(verified.header, '__proto__')).toBe(false);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it('bounds cache size via maxKeys LRU eviction and works across Keycloak, Okta, Auth0, and Clerk mappers', async () => {
    const key = await generateEcKeyPair('k-mapper');
    const nowSec = 1_700_000_000;

    // Mapper unit checks
    const kc = keycloakClaimMapper({ clientId: 'billing-api' })(
      {
        sub: 'kc-1',
        email: 'kc@example.com',
        preferred_username: 'kcuser',
        realm_access: { roles: ['user'] },
        resource_access: {
          'billing-api': { roles: ['invoices:read'] },
          'other-api': { roles: ['superadmin'] },
        },
        scope: 'openid profile email',
      },
      'kc'
    );
    expect(kc.roles).toEqual(['user', 'invoices:read']);
    expect(kc.roles).not.toContain('superadmin');
    expect(kc.permissions).toEqual(['openid', 'profile', 'email']);

    const okta = oktaClaimMapper()(
      {
        sub: 'ok-1',
        email: 'ok@example.com',
        groups: ['Engineering', 'Admins'],
        scp: ['orders:read', 'orders:write'],
      },
      'okta'
    );
    expect(okta.roles).toEqual(['Engineering', 'Admins']);
    expect(okta.permissions).toEqual(['orders:read', 'orders:write']);

    const auth0 = auth0ClaimMapper({
      namespace: 'https://app.example.com/',
      allowOrgIdAsTenantId: true,
    })(
      {
        sub: 'a0-1',
        'https://app.example.com/roles': ['owner'],
        permissions: ['write:docs'],
        scope: 'read:docs',
        org_id: 'org_99',
      },
      'auth0'
    );
    expect(auth0.roles).toBeUndefined();
    expect(auth0.permissions).toBeUndefined();
    expect(auth0.grants).toEqual([
      { tenantId: 'org_99', path: [], roles: ['owner'], permissions: ['write:docs', 'read:docs'] },
    ]);
    expect(auth0.scope).toEqual({ tenantId: 'org_99', path: [] });

    const clerk = clerkClaimMapper({ allowOrgIdAsTenantId: true })(
      {
        sub: 'clk_1',
        sid: 'sess_clk',
        org_id: 'org_clerk',
        org_role: 'org:admin',
        org_permissions: ['org:members:manage'],
      },
      'clerk'
    );
    expect(clerk.principal.id).toBe('clk_1');
    expect(clerk.sessionId).toBe('sess_clk');
    expect(clerk.roles).toBeUndefined();
    expect(clerk.permissions).toBeUndefined();
    expect(clerk.grants).toEqual([
      {
        tenantId: 'org_clerk',
        path: [],
        roles: ['org:admin'],
        permissions: ['org:members:manage'],
      },
    ]);
    expect(clerk.scope).toEqual({ tenantId: 'org_clerk', path: [] });

    // Provider integration + abstain on missing bearer
    const provider = jwksAuthProvider({
      name: 'clerk',
      jwksUri: 'https://clerk.example.com/.well-known/jwks.json',
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([key.publicJwk]),
      mapClaims: clerkClaimMapper({ allowOrgIdAsTenantId: true }),
    });

    expect(await provider.authenticate(createMockContext({ headers: {} }))).toMatchObject({
      status: 'abstain',
    });
    expect(
      await provider.authenticate(createMockContext({ headers: { authorization: 'Basic abc' } }))
    ).toMatchObject({ status: 'abstain' });

    const tok = await signJwt(
      'ES256',
      key.privateKey,
      { sub: 'clk_9', org_id: 'org_1', org_role: 'org:member', exp: nowSec + 300 },
      { kid: 'k-mapper' }
    );
    const res = await provider.authenticate(
      createMockContext({ headers: { authorization: `Bearer ${tok}` } })
    );
    expect(res.status).toBe('authenticated');
    if (res.status === 'authenticated') {
      expect(res.auth.principal.id).toBe('clk_9');
      expect(res.auth.scope?.tenantId).toBe('org_1');
      expect(res.auth.grants).toEqual([
        { tenantId: 'org_1', path: [], roles: ['org:member'], permissions: [] },
      ]);
      expect(res.auth.roles).toEqual([]);
      expect(Object.isFrozen(res.auth)).toBe(true);
    }
  });

  it('validates jwksUri and algorithms configuration', () => {
    expect(() => createJwksVerifier({ jwksUri: '' })).toThrow(/jwksUri/);
    expect(() => createJwksVerifier({ jwksUri: 'https://idp.example.com/jwks', algorithms: [] })).toThrow(
      /at least one algorithm/
    );
    expect(() =>
      createJwksVerifier({
        jwksUri: 'https://idp.example.com/jwks',
        algorithms: ['HS256' as unknown as 'RS256'],
      })
    ).toThrow(/unsupported algorithm/);
  });

  it('surfaces 503 on JWKS fetch network error, invalid JSON, malformed keys payload, and timeout', async () => {
    const rsa = await generateRsaKeyPair('r-err');
    const token = await signJwt('RS256', rsa.privateKey, { sub: 'u1', exp: 2_000_000_000 }, { kid: 'r-err' });

    const networkFail = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      clock: () => 1_700_000_000_000,
      fetch: vi.fn(async () => {
        throw new TypeError('connection reset');
      }),
    });
    await expect(networkFail.verify(token)).rejects.toMatchObject({ status: 503 });

    const badJson = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      clock: () => 1_700_000_000_000,
      fetch: vi.fn(async () => new Response('not-json', { status: 200 })),
    });
    await expect(badJson.verify(token)).rejects.toMatchObject({ status: 503 });

    const missingKeys = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      clock: () => 1_700_000_000_000,
      fetch: vi.fn(async () => new Response(JSON.stringify({ wrong: [] }), { status: 200 })),
    });
    await expect(missingKeys.verify(token)).rejects.toMatchObject({ status: 503 });

    const timedOut = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      timeoutMs: 15,
      clock: () => 1_700_000_000_000,
      fetch: vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          })
      ),
    });
    await expect(timedOut.verify(token)).rejects.toMatchObject({ status: 503 });
  });

  it('skips non-JWK entries, evicts least-recently-used CryptoKeys at maxKeys, and resets on clearCache()', async () => {
    const nowSec = 1_700_000_000;
    const k1 = await generateEcKeyPair('k1');
    const k2 = await generateEcKeyPair('k2');
    const k3 = await generateEcKeyPair('k3');
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ keys: [null, { noKty: true }, k1.publicJwk, k2.publicJwk, k3.publicJwk] }), {
        status: 200,
      })
    );
    const importSpy = vi.spyOn(crypto.subtle, 'importKey');
    try {
      const verifier = createJwksVerifier({
        jwksUri: 'https://idp.example.com/jwks',
        maxKeys: 2,
        clock: () => nowSec * 1000,
        fetch: fetchMock,
      });

      const t1 = await signJwt('ES256', k1.privateKey, { sub: 'u1', exp: nowSec + 100 }, { kid: 'k1' });
      const t2 = await signJwt('ES256', k2.privateKey, { sub: 'u2', exp: nowSec + 100 }, { kid: 'k2' });
      const t3 = await signJwt('ES256', k3.privateKey, { sub: 'u3', exp: nowSec + 100 }, { kid: 'k3' });

      await verifier.verify(t1);
      await verifier.verify(t2);
      // Touch k1 so k2 becomes LRU and gets evicted when k3 is imported
      await verifier.verify(t1);
      await verifier.verify(t3);
      const beforeReimport = importSpy.mock.calls.length;

      await verifier.verify(t1);
      expect(importSpy.mock.calls.length).toBe(beforeReimport);

      await verifier.verify(t2);
      expect(importSpy.mock.calls.length).toBe(beforeReimport + 1);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      verifier.clearCache();
      await verifier.verify(t1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      importSpy.mockRestore();
    }
  });

  it('rejects aborted signal, malformed JWT framing, invalid base64url/JSON, crit errors, bad kid, and wrong signature length', async () => {
    const nowSec = 1_700_000_000;
    const ec = await generateEcKeyPair('ec-fmt');
    const badOnly: JwksKey = {
      kty: 'EC',
      crv: 'P-256',
      kid: 'bad-only',
      use: 'sig',
      alg: 'ES256',
      x: '!!!',
      y: '!!!',
    };
    const verifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      understoodCritHeaders: ['x-ok'],
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([ec.publicJwk, badOnly]),
    });

    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    await expect(verifier.verify('a.b.c', controller.signal)).rejects.toMatchObject({ status: 401 });
    await expect(verifier.verify('')).rejects.toMatchObject({ status: 401 });
    await expect(verifier.verify('only.two')).rejects.toMatchObject({ status: 401 });
    await expect(verifier.verify('a..c')).rejects.toMatchObject({ status: 401 });
    await expect(verifier.verify('a.b.c')).rejects.toMatchObject({ status: 401 });
    await expect(verifier.verify(`${base64UrlEncode(encoder.encode('{bad'))}.e30.AA`)).rejects.toMatchObject({
      status: 401,
    });
    await expect(verifier.verify(`${encodeJson([])}.e30.AA`)).rejects.toMatchObject({ status: 401 });

    const validPayload = { sub: 'u1', exp: nowSec + 100 };
    for (const badHeader of [
      { crit: [] },
      { crit: ['x-ok', 'x-ok'], 'x-ok': 1 },
      { crit: ['x-ok'] },
      { kid: '' },
      { kid: 123 },
    ]) {
      const tok = await signJwt('ES256', ec.privateKey, validPayload, badHeader);
      await expect(verifier.verify(tok)).rejects.toMatchObject({ status: 401 });
    }

    const shortSigTok = `${encodeJson({ alg: 'ES256', kid: 'ec-fmt' })}.${encodeJson(validPayload)}.${base64UrlEncode(new Uint8Array(32))}`;
    await expect(verifier.verify(shortSigTok)).rejects.toMatchObject({ status: 401 });

    const otherEc = await generateEcKeyPair('ec-other');
    const wrongSigTok = await signJwt('ES256', otherEc.privateKey, validPayload, { kid: 'ec-fmt' });
    await expect(verifier.verify(wrongSigTok)).rejects.toMatchObject({ status: 401 });

    const badImportTok = await signJwt('ES256', ec.privateKey, validPayload, { kid: 'bad-only' });
    await expect(verifier.verify(badImportTok)).rejects.toMatchObject({ status: 401 });

    const noKidResult = await verifier.verify(await signJwt('ES256', ec.privateKey, validPayload));
    expect(noKidResult.payload.sub).toBe('u1');
    expect(noKidResult.kid).toBeUndefined();

    const headerSeg = encodeJson({ alg: 'ES256', kid: 'ec-fmt' });
    const arrayPayloadInput = `${headerSeg}.${encodeJson(['not', 'object'])}`;
    const arrayPayloadSig = new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ec.privateKey, encoder.encode(arrayPayloadInput))
    );
    await expect(verifier.verify(`${arrayPayloadInput}.${base64UrlEncode(arrayPayloadSig)}`)).rejects.toMatchObject({
      status: 401,
    });

    const badJsonPayloadInput = `${headerSeg}.${base64UrlEncode(encoder.encode('{broken'))}`;
    const badJsonPayloadSig = new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ec.privateKey, encoder.encode(badJsonPayloadInput))
    );
    await expect(
      verifier.verify(`${badJsonPayloadInput}.${base64UrlEncode(badJsonPayloadSig)}`)
    ).rejects.toMatchObject({ status: 401 });
  });

  it('validates no-kid mismatch, non-string token_use, requireExp, non-numeric exp/nbf, and missing iat with maxTokenAgeMs', async () => {
    const nowSec = 1_700_000_000;
    const ec = await generateEcKeyPair('ec-c');
    const rsa = await generateRsaKeyPair('rsa-only');

    const mismatchVerifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([rsa.publicJwk]),
    });
    await expect(
      mismatchVerifier.verify(await signJwt('ES256', ec.privateKey, { sub: 'u', exp: nowSec + 100 }))
    ).rejects.toMatchObject({ status: 401 });

    const verifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      issuer: ['https://a.example', 'https://b.example'],
      expectedTokenUse: 'access',
      maxTokenAgeMs: 60_000,
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([ec.publicJwk]),
    });

    for (const payload of [
      { sub: 'u', iss: 'https://a.example', token_use: 42, iat: nowSec, exp: nowSec + 100 },
      { sub: 'u', iss: 'https://a.example', token_use: 'access', iat: nowSec },
      { sub: 'u', iss: 'https://a.example', token_use: 'access', iat: nowSec, exp: 'soon' },
      { sub: 'u', iss: 'https://a.example', token_use: 'access', iat: nowSec, exp: nowSec + 100, nbf: 'later' },
      { sub: 'u', iss: 'https://a.example', token_use: 'access', exp: nowSec + 100 },
    ]) {
      await expect(
        verifier.verify(await signJwt('ES256', ec.privateKey, payload, { kid: 'ec-c' }))
      ).rejects.toMatchObject({ status: 401 });
    }

    const noExpVerifier = createJwksVerifier({
      jwksUri: 'https://idp.example.com/jwks',
      requireExp: false,
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([ec.publicJwk]),
    });
    const res = await noExpVerifier.verify(await signJwt('ES256', ec.privateKey, { sub: 'no-exp' }, { kid: 'ec-c' }));
    expect(res.payload.sub).toBe('no-exp');
  });

  it('covers claim mapper optional branches, missing sub rejection, and jwksAuthProvider error forwarding', async () => {
    const key = await generateEcKeyPair('k-def');
    const nowSec = 1_700_000_000;

    expect(() => keycloakClaimMapper()({}, 'kc')).toThrow(/sub/);
    expect(() => oktaClaimMapper()({ sub: '' }, 'okta')).toThrow(/sub/);

    const kc = keycloakClaimMapper({ clientId: 'app' })(
      {
        sub: 'k1',
        name: 'Full Name',
        preferred_username: 'ignored',
        realm_access: { roles: ['r1', 123, ''] },
        resource_access: { app: 'not-object' },
        scope: '   ',
        tenant_id: 't-kc',
        sid: 'sid-kc',
      },
      'kc'
    );
    expect(kc.principal.name).toBe('Full Name');
    expect(kc.roles).toBeUndefined();
    expect(kc.permissions).toBeUndefined();
    expect(kc.grants).toEqual([{ tenantId: 't-kc', path: [], roles: ['r1'], permissions: [] }]);
    expect(kc.scope).toEqual({ tenantId: 't-kc', path: [] });
    expect(kc.sessionId).toBe('sid-kc');

    const kcDistinct = keycloakClaimMapper()(
      { sub: 'k2', tenant_id: 't-real', org_id: 'org-real' },
      'kc'
    );
    expect(kcDistinct.scope).toEqual({ tenantId: 't-real', path: [{ kind: 'org', id: 'org-real' }] });

    const okta = oktaClaimMapper({
      rolesClaim: 'custom_roles',
      permissionsClaim: 'custom_scp',
      allowOrgIdAsTenantId: true,
    })(
      { sub: 'o1', name: 'Okta User', scope: 'read write', org_id: 'org-ok' },
      'okta'
    );
    expect(okta.principal.name).toBe('Okta User');
    expect(okta.permissions).toBeUndefined();
    expect(okta.grants).toEqual([
      { tenantId: 'org-ok', path: [], roles: [], permissions: ['read', 'write'] },
    ]);
    expect(okta.scope).toEqual({ tenantId: 'org-ok', path: [] });

    const oktaNoFallback = oktaClaimMapper()(
      { sub: 'o2', scope: 'read', org_id: 'org-only' },
      'okta'
    );
    expect(oktaNoFallback.scope).toBeUndefined();
    expect(oktaNoFallback.grants).toBeUndefined();

    const auth0Default = auth0ClaimMapper()(
      { sub: 'a1', email: 'a@x.com', name: 'A0', roles: ['member'], tenant_id: 't-a0' },
      'auth0'
    );
    expect(auth0Default.principal.email).toBe('a@x.com');
    expect(auth0Default.principal.name).toBe('A0');
    expect(auth0Default.roles).toBeUndefined();
    expect(auth0Default.grants).toEqual([
      { tenantId: 't-a0', path: [], roles: ['member'], permissions: [] },
    ]);
    expect(auth0Default.scope).toEqual({ tenantId: 't-a0', path: [] });

    const auth0Distinct = auth0ClaimMapper()(
      { sub: 'a2', tenant_id: 't-a0-real', org_id: 'org-a0-real' },
      'auth0'
    );
    expect(auth0Distinct.scope).toEqual({ tenantId: 't-a0-real', path: [{ kind: 'org', id: 'org-a0-real' }] });

    const clerk = clerkClaimMapper()(
      { sub: 'c1', email: 'c@x.com', name: 'Clk', roles: ['r'], permissions: ['p'], tenant_id: 't-c' },
      'clerk'
    );
    expect(clerk.principal.email).toBe('c@x.com');
    expect(clerk.principal.name).toBe('Clk');
    expect(clerk.roles).toBeUndefined();
    expect(clerk.permissions).toBeUndefined();
    expect(clerk.grants).toEqual([{ tenantId: 't-c', path: [], roles: ['r'], permissions: ['p'] }]);

    const provider = jwksAuthProvider({
      jwksUri: 'https://idp.example.com/.well-known/jwks.json',
      clock: () => nowSec * 1000,
      fetch: makeJwksFetch([key.publicJwk]),
    });
    expect(
      await provider.authenticate(createMockContext({ headers: { authorization: 'Bearer   ' } }))
    ).toMatchObject({ status: 'unauthenticated', statusCode: 401 });
    expect(
      await provider.authenticate(createMockContext({ headers: { authorization: 'Bearer bad.jwt' } }))
    ).toMatchObject({ status: 'unauthenticated', statusCode: 401 });

    const validTok = await signJwt(
      'ES256',
      key.privateKey,
      {
        sub: 'u-default',
        email: 'u@x.com',
        name: 'Default User',
        roles: ['user'],
        permissions: ['p1'],
        scope: 's1',
        sid: 'sid-1',
        iat: nowSec - 5,
        exp: nowSec + 300,
      },
      { kid: 'k-def' }
    );
    const authed = await provider.authenticate(
      createMockContext({ headers: { authorization: `Bearer ${validTok}` } })
    );
    expect(authed.status).toBe('authenticated');
    if (authed.status === 'authenticated') {
      expect(authed.auth.principal.email).toBe('u@x.com');
      expect(authed.auth.principal.name).toBe('Default User');
      expect(authed.auth.permissions).toEqual(['p1', 's1']);
      expect(authed.auth.sessionId).toBe('sid-1');
    }

    const failingProvider = jwksAuthProvider({
      jwksUri: 'https://idp.example.com/.well-known/jwks.json',
      clock: () => nowSec * 1000,
      fetch: vi.fn(async () => new Response('down', { status: 503 })),
    });
    await expect(
      failingProvider.authenticate(createMockContext({ headers: { authorization: `Bearer ${validTok}` } }))
    ).rejects.toMatchObject({ status: 503 });
  });
});
