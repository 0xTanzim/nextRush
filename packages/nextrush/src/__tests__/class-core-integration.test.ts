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
    registerControllers(app, [ItemController]);

    // 1. GET + ROUTE_METADATA coherence
    const routes = app.router?.getRoutes() ?? [];
    const listRoute = routes.find((r) => r.method === 'GET' && r.path === '/items');
    expect(listRoute).toBeDefined();
    expect(listRoute?.metadata?.summary).toBe('List items');
    expect(listRoute?.metadata?.tags).toEqual(['items']);

    const getRes = await app.fetch(new Request('http://localhost/items'));
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ ok: true });

    // 2. OPTIONS mounted via app.router.options + @HttpCode(204) + @SetHeader
    const optRes = await app.fetch(new Request('http://localhost/items', { method: 'OPTIONS' }));
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('allow')).toBe('GET, POST, OPTIONS');

    // 3. Lazy bodyParser + @Validate + @HttpCode(201)
    const postOk = await app.fetch(
      new Request('http://localhost/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Ada' }),
      }),
    );
    expect(postOk.status).toBe(201);
    expect(await postOk.json()).toEqual({ created: 'Ada' });

    const postBad = await app.fetch(
      new Request('http://localhost/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'A' }),
      }),
    );
    expect(postBad.status).toBe(400);

    // 4. @UseGuard returning false -> 403 (via ForbiddenError, not 500)
    const guardRes = await app.fetch(new Request('http://localhost/items/secret'));
    expect(guardRes.status).toBe(403);

    // 5. @Redirect
    const redirRes = await app.fetch(new Request('http://localhost/items/go'));
    expect(redirRes.status).toBe(302);
    expect(redirRes.headers.get('location')).toBe('/items');
  });
});
