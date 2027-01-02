import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { errorHandler } from '@nextrush/errors';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { TENANT_CONTEXT_KEY } from '@nextrush/stage-meta';
import type { Middleware, ScopeNode } from '@nextrush/types';
import { createAuth, okAuth } from '../index.js';
import { createJwksVerifier, type JwksKey } from '../jwks.js';

const encoder = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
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
  const header = b64url(encoder.encode(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid })));
  const body = b64url(encoder.encode(JSON.stringify(payload)));
  const input = `${header}.${body}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(input))
  );
  return `${input}.${b64url(signature)}`;
}

function ambient(tenantId: string, path: readonly ScopeNode[]): Middleware {
  return (ctx, next) => {
    (ctx.state as Record<string | symbol, unknown>)[TENANT_CONTEXT_KEY] = Object.freeze({
      tenantId,
      path: Object.freeze(path.map((n) => Object.freeze({ ...n }))),
      data: Object.freeze({ secret: `${tenantId}:${JSON.stringify(path)}` }),
    });
    return next();
  };
}

describe('grant path containment on identity-only routes and JWKS response bounds', () => {
  it('rejects path-scoped grants on sibling and ancestor paths even without role checks', async () => {
    const compA: ScopeNode = { kind: 'company', id: 'comp-a' };
    const compB: ScopeNode = { kind: 'company', id: 'comp-b' };

    const auth = createAuth({
      provider: {
        name: 'comp-a-only',
        authenticate: () =>
          okAuth({
            id: 'usr-a',
            grants: [{ tenantId: 'acme', path: [compA], roles: ['HR'], permissions: [], inherit: true }],
          }),
      },
    });

    const app = createApp();
    app.use(errorHandler());
    const router = createRouter();
    router.get('/granted', ambient('acme', [compA]), auth.protect(), (ctx) => ctx.json({ ok: true }));
    router.get('/sibling', ambient('acme', [compB]), auth.protect(), (ctx) => ctx.json({ ok: true }));
    router.get('/root', ambient('acme', []), auth.protect(), (ctx) => ctx.json({ ok: true }));
    router.get(
      '/explicit-allow',
      ambient('acme', [compB]),
      auth.protect(() => ({ allow: true })),
      (ctx) => ctx.json({ ok: true })
    );
    app.route('/', router);
    const handler = toFetchHandler(app);

    expect((await handler(new Request('http://localhost/granted'))).status).toBe(200);
    expect((await handler(new Request('http://localhost/sibling'))).status).toBe(403);
    expect((await handler(new Request('http://localhost/root'))).status).toBe(403);
    expect((await handler(new Request('http://localhost/explicit-allow'))).status).toBe(403);
  });

  it('rejects JWKS responses exceeding the snapshot key cap or the byte size cap', async () => {
    const key = await createEcKey('kid-1');
    const token = await signJwt(key.privateKey, { sub: 'u1', exp: 2_000_000_000 }, 'kid-1');

    const manyKeysVerifier = createJwksVerifier({
      jwksUri: 'https://idp.example.test/jwks-many',
      maxKeys: 8,
      fetch: async () =>
        new Response(
          JSON.stringify({
            keys: Array.from({ length: 80 }, (_, i) => ({
              kty: 'EC',
              crv: 'P-256',
              kid: `k-${i}`,
            })),
          }),
          { status: 200 }
        ),
    });
    await expect(manyKeysVerifier.verify(token)).rejects.toMatchObject({ status: 503 });

    const oversizedVerifier = createJwksVerifier({
      jwksUri: 'https://idp.example.test/jwks-big',
      fetch: async () =>
        new Response(JSON.stringify({ keys: [], pad: 'x'.repeat(300_000) }), {
          status: 200,
        }),
    });
    await expect(oversizedVerifier.verify(token)).rejects.toMatchObject({ status: 503 });
  });
});
