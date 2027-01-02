import { describe, expect, it } from 'vitest';
import { createJwksVerifier, type JwksKey } from '../jwks.js';

const encoder = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function jsonSegment(value: unknown): string {
  return b64url(encoder.encode(JSON.stringify(value)));
}

async function createEcKey(kid: string) {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JwksKey;
  return {
    privateKey: pair.privateKey,
    publicJwk: { ...jwk, kid, use: 'sig', alg: 'ES256' } as JwksKey,
  };
}

async function signJwt(privateKey: CryptoKey, payload: Record<string, unknown>, kid: string): Promise<string> {
  const input = `${jsonSegment({ alg: 'ES256', typ: 'JWT', kid })}.${jsonSegment(payload)}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(input))
  );
  return `${input}.${b64url(signature)}`;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('red-team regressions: JWKS cache and cancellation', () => {
  it('does not fetch an empty JWKS document twice for one unknown-kid verification', async () => {
    let fetchCalls = 0;
    const verifier = createJwksVerifier({
      jwksUri: 'https://identity.example.test/jwks',
      fetch: async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ keys: [] }), { status: 200 });
      },
    });
    const key = await createEcKey('kid-a');
    const token = await signJwt(key.privateKey, { sub: 'user-a', exp: 2_000_000_000 }, 'kid-a');

    await expect(verifier.verify(token)).rejects.toMatchObject({ status: 401 });
    expect(fetchCalls).toBe(1);
  });

  it('honours a caller abort that occurs while a JWKS fetch is in flight', async () => {
    const key = await createEcKey('kid-abort');
    const started = deferred<boolean>();
    const finishFetch = deferred<Response>();
    const verifier = createJwksVerifier({
      jwksUri: 'https://identity.example.test/jwks',
      fetch: async () => {
        started.resolve(true);
        return finishFetch.promise;
      },
    });
    const token = await signJwt(key.privateKey, { sub: 'user-a', exp: 2_000_000_000 }, 'kid-abort');
    const controller = new AbortController();
    const verification = verifier.verify(token, controller.signal);

    await started.promise;
    controller.abort(new Error('request disconnected'));
    finishFetch.resolve(new Response(JSON.stringify({ keys: [key.publicJwk] }), { status: 200 }));

    await expect(verification).rejects.toMatchObject({ status: 401 });
  });

  it('prevents an in-flight pre-clear JWKS response from repopulating the cache after clearCache()', async () => {
    let nowMs = 1_700_000_000_000;
    const key = await createEcKey('kid-clear');
    const refreshStarted = deferred<boolean>();
    const finishRefresh = deferred<Response>();
    let fetchCalls = 0;
    const verifier = createJwksVerifier({
      jwksUri: 'https://identity.example.test/jwks',
      ttlMs: 1_000,
      minRefreshIntervalMs: 0,
      clock: () => nowMs,
      fetch: async () => {
        fetchCalls += 1;
        if (fetchCalls === 1) {
          return new Response(JSON.stringify({ keys: [key.publicJwk] }), { status: 200 });
        }
        if (fetchCalls === 2) {
          refreshStarted.resolve(true);
          return finishRefresh.promise;
        }
        return new Response(JSON.stringify({ keys: [] }), { status: 200 });
      },
    });
    const token = await signJwt(key.privateKey, { sub: 'user-a', exp: 2_000_000_000 }, 'kid-clear');

    await verifier.verify(token);
    nowMs += 1_001;
    const refreshing = verifier.verify(token);
    await refreshStarted.promise;

    verifier.clearCache();
    finishRefresh.resolve(new Response(JSON.stringify({ keys: [key.publicJwk] }), { status: 200 }));
    await expect(refreshing).rejects.toMatchObject({ status: 401 });

    await expect(verifier.verify(token)).rejects.toMatchObject({ status: 401 });
    expect(fetchCalls).toBe(4);
  });
});

describe('red-team regression: JWKS claim validation with invalid clocks', () => {
  it('rejects expired tokens when the injected JWKS verifier clock is non-finite', async () => {
    const key = await createEcKey('kid-clock');
    const verifier = createJwksVerifier({
      jwksUri: 'https://identity.example.test/jwks',
      clock: () => Number.NaN,
      fetch: async () =>
        new Response(JSON.stringify({ keys: [key.publicJwk] }), { status: 200 }),
    });
    const token = await signJwt(
      key.privateKey,
      { sub: 'user-clock', iat: 1_600_000_000, exp: 1_600_000_001 },
      'kid-clock'
    );

    await expect(verifier.verify(token)).rejects.toMatchObject({ status: 401 });
  });
});
