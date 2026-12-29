import { describe, expect, it } from 'vitest';
import { GET_RESPONSE_HEADER_KEY, OUTGOING_RESPONSE } from '@nextrush/http-codec/symbols';
import { StageKind } from '@nextrush/stage-meta';
import type { CompiledRouteIR, Context } from '@nextrush/types';
import { SNAPSHOT_RESPONSE_HEADERS_KEY } from '../symbols.js';
import { SlimWebContext } from '../web-context-base.js';
import { DeadlineScheduler } from '../deadline-scheduler.js';
import { createNativeRouteHandler } from '../native-routes.js';

class TestWebContext extends SlimWebContext {
  constructor(req: Request) {
    super(req, '127.0.0.1', 'edge');
  }
}

describe('SlimWebContext post-flush record hydration', () => {
  it('preserves responded=true, content-type, and body after getResponse() triggers _ensureRecord()', () => {
    const ctx = new TestWebContext(new Request('http://localhost/ok'));
    ctx.json({ ok: true });
    expect(ctx.responded).toBe(true);

    const res = ctx.getResponse();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');

    const record = ctx as unknown as Record<symbol, unknown>;
    const getHeader = record[GET_RESPONSE_HEADER_KEY] as (name: string) => string | undefined;
    const snapshot = record[SNAPSHOT_RESPONSE_HEADERS_KEY] as () => Record<string, string>;
    const outgoing = record[OUTGOING_RESPONSE] as {
      committed: boolean;
      contentType?: string;
      body: unknown;
    };

    expect(getHeader.call(ctx, 'content-type')).toBe('application/json');
    expect(snapshot.call(ctx)).toMatchObject({ 'content-type': 'application/json' });
    expect(ctx.responded).toBe(true);
    expect(outgoing.committed).toBe(true);
    expect(outgoing.contentType).toBe('application/json');
    expect(outgoing.body).toBe('{"ok":true}');
  });

  it('keeps ctx.responded true when ctx.set() is called after getResponse()', () => {
    const ctx = new TestWebContext(new Request('http://localhost/ok'));
    ctx.json({ ok: true });
    ctx.getResponse();

    ctx.set('x-late', '1');
    expect(ctx.responded).toBe(true);

    let enteredLateBranch = false;
    if (!ctx.responded) {
      enteredLateBranch = true;
      ctx.json({ error: 'late' }, 500);
    }
    expect(enteredLateBranch).toBe(false);
    expect(ctx.status).toBe(200);
  });

  it('preserves adopted Web Response headers when _ensureRecord() runs after getResponse()', () => {
    const ctx = new TestWebContext(new Request('http://localhost/adopted'));
    const adopted = ctx._adoptWebResponse(
      new Response('hello', {
        status: 201,
        headers: { 'content-type': 'text/plain', 'x-adopted': 'yes' },
      })
    );
    expect(adopted).toBe(true);

    const res = ctx.getResponse();
    expect(res.status).toBe(201);

    const record = ctx as unknown as Record<symbol, unknown>;
    const getHeader = record[GET_RESPONSE_HEADER_KEY] as (name: string) => string | undefined;
    expect(getHeader.call(ctx, 'content-type')).toBe('text/plain');
    expect(getHeader.call(ctx, 'x-adopted')).toBe('yes');
    expect(ctx.responded).toBe(true);
  });
});

describe('createNativeRouteHandler scheduler option', () => {
  it('registers active deadlines on options.scheduler when positional scheduler is omitted', async () => {
    const external = new DeadlineScheduler();
    let releaseHandler: (() => void) | undefined;
    const route = {
      id: 2,
      method: 'GET',
      pattern: '/slow',
      params: [],
      handler: async (ctx: Context) => {
        await new Promise<void>((resolve) => {
          releaseHandler = resolve;
        });
        ctx.json({ ok: true });
      },
      middlewares: [],
      stages: [
        {
          kind: StageKind.HANDLER,
          fn: async (ctx: Context) => {
            await new Promise<void>((resolve) => {
              releaseHandler = resolve;
            });
            ctx.json({ ok: true });
          },
        },
      ],
    } as unknown as CompiledRouteIR;

    const handler = createNativeRouteHandler(route, {
      timeout: 5_000,
      scheduler: external,
      onError: async () => new Response('err', { status: 500 }),
      makeContext: (req) => new TestWebContext(req) as unknown as Context,
    });

    const pending = Promise.resolve(handler(new Request('http://localhost/slow')));
    expect(external.activeCount).toBe(1);
    releaseHandler?.();
    const res = await pending;
    expect(res.status).toBe(200);
    expect(external.activeCount).toBe(0);
    external.dispose();
  });
});
