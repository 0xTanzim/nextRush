import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import * as testingApi from '../index';

describe('testRequest(app, input, init?) from @nextrush/testing', () => {
  it('executes string path, URL, and Request inputs against an Application cleanly', async () => {
    const api = testingApi as unknown as {
      testRequest?: (
        app: ReturnType<typeof createApp>,
        input: string | URL | Request,
        init?: RequestInit
      ) => Promise<Response>;
    };

    expect(typeof api.testRequest).toBe('function');

    const app = createApp({ router: createRouter() });
    app.get('/users/:id', (ctx) => {
      ctx.json({ id: ctx.params.id, q: ctx.query.tab ?? null });
    });
    app.post('/echo', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ received: text }, 201);
    });

    const r1 = await api.testRequest!(app, '/users/42?tab=profile');
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({ id: '42', q: 'profile' });

    const r2 = await api.testRequest!(app, new URL('http://localhost/users/7'));
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual({ id: '7', q: null });

    const r3 = await api.testRequest!(
      app,
      new Request('http://localhost/echo', {
        method: 'POST',
        body: 'hello',
      })
    );
    expect(r3.status).toBe(201);
    expect(await r3.json()).toEqual({ received: 'hello' });

    await app.close();
  });
});
