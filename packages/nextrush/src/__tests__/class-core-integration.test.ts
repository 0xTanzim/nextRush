import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';
import { createApp } from '../index.js';
import { errorHandler } from '@nextrush/errors';
import { bodyParser } from '@nextrush/body-parser';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Options,
  Post,
  Redirect,
  SetHeader,
  Summary,
  Tags,
  UseGuard,
  Validate,
  registerControllers,
  type StandardSchemaV1,
} from '../class.js';

describe('nextrush/class real Application integration', () => {
  it('mounts controllers on Application (including @Options, @HttpCode, @SetHeader, @Redirect, lazy bodyParser, @UseGuard 403, @Validate, and ROUTE_METADATA)', async () => {
    const nameSchema: StandardSchemaV1<{ name: string }, { name: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value: unknown) {
          if (
            typeof value === 'object' &&
            value !== null &&
            'name' in value &&
            typeof (value as { name?: unknown }).name === 'string' &&
            (value as { name: string }).name.length >= 2
          ) {
            return { value: value as { name: string } };
          }
          return { issues: [{ message: 'name must be >= 2 chars', path: ['name'] }] };
        },
      },
    };

    @Controller('/items')
    class ItemController {
      @Get('/')
      @Summary('List items')
      @Tags('items')
      list() {
        return { ok: true };
      }

      @Options('/')
      @HttpCode(204)
      @SetHeader('Allow', 'GET, POST, OPTIONS')
      preflight() {
        return undefined;
      }

      @Post('/')
      @HttpCode(201)
      @Validate(nameSchema)
      create(@Body() body: { name: string }) {
        return { created: body.name };
      }

      @Get('/secret')
      @UseGuard(() => false)
      secret() {
        return { secret: true };
      }

      @Get('/go')
      @Redirect('/items', 302)
      go() {
        return undefined;
      }
    }

    const app = createApp();
    app.use(errorHandler());
    app.use(bodyParser({ lazy: true }));
    registerControllers(app as unknown as Parameters<typeof registerControllers>[0], [ItemController]);

    const routes = app.router?.compileRoutes() ?? [];
    const listRoute = routes.find((r) => r.method === 'GET' && r.pattern === '/items');
    expect(listRoute).toMatchObject({ method: 'GET', pattern: '/items' });
    expect(listRoute?.metadata?.summary).toBe('List items');
    expect(listRoute?.metadata?.tags).toEqual(['items']);

    const getRes = await appFetch(app, new Request('http://localhost/items'));
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ ok: true });

    const optRes = await appFetch(app, new Request('http://localhost/items', { method: 'OPTIONS' }));
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('allow')).toBe('GET, POST, OPTIONS');

    const postOk = await appFetch(app, 
      new Request('http://localhost/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Ada' }),
      }),
    );
    expect(postOk.status).toBe(201);
    expect(await postOk.json()).toEqual({ created: 'Ada' });

    const postBad = await appFetch(app, 
      new Request('http://localhost/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'A' }),
      }),
    );
    expect(postBad.status).toBe(400);

    const guardRes = await appFetch(app, new Request('http://localhost/items/secret'));
    expect(guardRes.status).toBe(403);

    const redirRes = await appFetch(app, new Request('http://localhost/items/go'));
    expect(redirRes.status).toBe(302);
    expect(redirRes.headers.get('location')).toBe('/items');
  });
});
