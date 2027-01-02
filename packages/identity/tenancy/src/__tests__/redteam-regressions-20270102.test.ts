import { describe, expect, it } from 'vitest';
import { createTenantResourcePool, defineTenancy, header, okTenant } from '../index.js';
import { createTenantVerifier } from '../propagation.js';
import { createTestTenant } from '../testing.js';

const encoder = new TextEncoder();
const secret = 'red-team-tenant-secret-which-is-at-least-32-bytes';

function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function signClaims(claims: Record<string, unknown>): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const payload = b64url(encoder.encode(JSON.stringify(claims)));
  const input = `v1.k1.${payload}`;
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(input)));
  return `${input}.${b64url(signature)}`;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const baseVerifierOptions = {
  audience: 'service-a',
  allowedIssuers: ['gateway'],
  keys: { k1: secret },
};

describe('red-team regressions: tenant propagation input validation', () => {
  it('rejects non-finite clockSkewMs during verifier construction', () => {
    expect(() => createTenantVerifier({ ...baseVerifierOptions, clockSkewMs: Number.NaN })).toThrow();
    expect(() => createTenantVerifier({ ...baseVerifierOptions, clockSkewMs: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => createTenantVerifier({ ...baseVerifierOptions, clockSkewMs: -1 })).toThrow();
  });

  it('rejects invalid maxPathDepth during verifier construction', () => {
    expect(() => createTenantVerifier({ ...baseVerifierOptions, maxPathDepth: Number.NaN })).toThrow();
    expect(() => createTenantVerifier({ ...baseVerifierOptions, maxPathDepth: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => createTenantVerifier({ ...baseVerifierOptions, maxPathDepth: -1 })).toThrow();
    expect(() => createTenantVerifier({ ...baseVerifierOptions, maxPathDepth: 1.5 })).toThrow();
  });

  it('rejects invalid maxTokenBytes during verifier construction', () => {
    expect(() => createTenantVerifier({ ...baseVerifierOptions, maxTokenBytes: Number.NaN })).toThrow();
    expect(() => createTenantVerifier({ ...baseVerifierOptions, maxTokenBytes: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => createTenantVerifier({ ...baseVerifierOptions, maxTokenBytes: 0 })).toThrow();
    expect(() => createTenantVerifier({ ...baseVerifierOptions, maxTokenBytes: -1 })).toThrow();
  });

  it('rejects NaN maxTokenBytes during verifier construction instead of disabling the cap', () => {
    expect(() =>
      createTenantVerifier({
        ...baseVerifierOptions,
        maxTokenBytes: Number.NaN,
        clock: () => 1_700_000_000 * 1000,
      })
    ).toThrow(/maxTokenBytes/i);
  });

  it('rejects an already expired signed token even when clock skew is configured', async () => {
    const nowSec = 1_700_000_000;
    const verifier = createTenantVerifier({
      ...baseVerifierOptions,
      clockSkewMs: 5_000,
      clock: () => nowSec * 1000,
    });
    const token = await signClaims({
      iss: 'gateway',
      aud: 'service-a',
      iat: nowSec - 10,
      exp: nowSec - 11,
      tid: 'tenant-a',
      path: [],
    });
    await expect(verifier.verify(token)).rejects.toMatchObject({ status: 401 });
  });

  it('rejects NaN clockSkewMs during verifier construction instead of disabling expiry checks', () => {
    expect(() =>
      createTenantVerifier({
        ...baseVerifierOptions,
        clockSkewMs: Number.NaN,
        clock: () => 1_700_000_000 * 1000,
      })
    ).toThrow(/clockSkewMs/i);
  });

  it('rejects signed claims whose expiration is earlier than issuance', async () => {
    const nowSec = 1_700_000_000;
    const verifier = createTenantVerifier({
      ...baseVerifierOptions,
      clockSkewMs: 5_000,
      clock: () => nowSec * 1000,
    });
    const token = await signClaims({
      iss: 'gateway',
      aud: 'service-a',
      iat: nowSec - 2,
      exp: nowSec - 3,
      tid: 'tenant-a',
      path: [],
    });
    await expect(verifier.verify(token)).rejects.toMatchObject({ status: 401 });
  });

  it('rejects a non-finite clock result rather than treating all timestamps as valid', async () => {
    const verifier = createTenantVerifier({
      ...baseVerifierOptions,
      clock: () => Number.NaN,
    });
    const token = await signClaims({
      iss: 'gateway',
      aud: 'service-a',
      iat: 1,
      exp: 2,
      tid: 'tenant-a',
      path: [],
    });
    await expect(verifier.verify(token)).rejects.toMatchObject({ status: 401 });
  });
});

describe('red-team regressions: shared tenant resource lifecycle', () => {
  const tenancy = defineTenancy('redteam-pool')
    .from(header())
    .resolve(({ value }) => okTenant(value, {}))
    .build();

  it('does not let one coalesced caller abort resource creation for other active callers', async () => {
    const started = deferred<boolean>();
    const finishCreate = deferred<{ ready: true }>();
    const firstSignal = new AbortController();
    let initSignal: AbortSignal | undefined;
    const pool = createTenantResourcePool(tenancy, {
      key: (tenant) => tenant.tenantId,
      create: (_tenant, { signal }) => {
        initSignal = signal;
        return new Promise<{ ready: true }>((resolve, reject) => {
          started.resolve(true);
          signal?.addEventListener('abort', () => reject(new Error('initializer aborted')), { once: true });
          void finishCreate.promise.then(resolve, reject);
        });
      },
      dispose: () => undefined,
    });
    const tenant = createTestTenant({ tenantId: 'tenant-a', data: {} });

    const first = pool.use(tenant, (resource) => resource.ready, { signal: firstSignal.signal });
    await started.promise;
    const second = pool.use(tenant, (resource) => resource.ready);

    firstSignal.abort(new Error('first request disconnected'));
    await expect(first).rejects.toThrow();
    expect(initSignal?.aborted).toBe(false);

    finishCreate.resolve({ ready: true });
    await expect(second).resolves.toBe(true);
    await pool.close();
  });

  it('waits for a disposer already in progress before close() resolves', async () => {
    const disposerStarted = deferred<boolean>();
    const finishDispose = deferred<boolean>();
    const pool = createTenantResourcePool(tenancy, {
      key: (tenant) => tenant.tenantId,
      create: (tenant) => ({ id: tenant.tenantId }),
      dispose: async () => {
        disposerStarted.resolve(true);
        await finishDispose.promise;
      },
    });
    const tenant = createTestTenant({ tenantId: 'tenant-close-race', data: {} });
    await pool.use(tenant, (resource) => resource.id);

    pool.invalidate('tenant-close-race');
    await disposerStarted.promise;

    let closeFinished = false;
    const closing = pool.close().then(() => {
      closeFinished = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(closeFinished).toBe(false);
    finishDispose.resolve(true);
    await closing;
    expect(closeFinished).toBe(true);
  });
});
