import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { handle, type NextRouteContext } from '../index';

const NO_PARAMS: NextRouteContext = { params: Promise.resolve({}) };

function productionApp() {
  const router = createRouter();
  router.get('/cookies', (ctx) => {
    ctx.set('set-cookie', 'session=abc; Path=/; HttpOnly');
    ctx.set('set-cookie', 'theme=dark; Path=/');
    ctx.json({ ok: true });
  });
  router.post('/echo', async (ctx) => {
    const body = await ctx.bodySource.json();
    ctx.json({ body });
  });
  return createApp({ router, env: 'production' });
}

describe('response header fidelity', () => {
  it('preserves both Set-Cookie headers instead of collapsing them', async () => {
    const GET = handle(productionApp());

    const response = await GET(new Request('http://localhost/cookies'), NO_PARAMS);

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([
      'session=abc; Path=/; HttpOnly',
      'theme=dark; Path=/',
    ]);
  });
});

describe('request body edge cases', () => {
  it('rejects an empty JSON body with a 400 INVALID_JSON error envelope', async () => {
    const GET = handle(productionApp());

    const response = await GET(
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '',
      }),
      NO_PARAMS,
    );

    expect(response.status).toBe(400);
    const body = (await response.json()) as { code: string; status: number };
    expect(body.code).toBe('INVALID_JSON');
    expect(body.status).toBe(400);
  });

  it('answers a pre-consumed body without leaking internals', async () => {
    const GET = handle(productionApp());
    const request = new Request('http://localhost/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: 'never-log-this' }),
    });
    await request.text();

    const response = await GET(request, NO_PARAMS);

    expect(response.status).toBe(400);
    const raw = await response.text();
    expect(raw).not.toContain('never-log-this');
    expect(raw).not.toContain('    at ');
    const body = JSON.parse(raw) as { schema: string; code: string; message: string };
    expect(body.schema).toBe('nextrush.error.v1');
    expect(body.code).toBe('BODY_CONSUMED');
    expect(body.message).toBe('Body has already been consumed');
  });
});
