import type { Context, NodeStreamLike } from '@nextrush/types';
import { isNodeReadable } from '@nextrush/http-codec/text';

type BinaryOrStream = Uint8Array | ArrayBuffer | ReadableStream | NodeStreamLike;

export function settleHandlerReturn(ctx: Context, value: unknown): void | Promise<void> {
  if (value === undefined || ctx.responded) return;

  if (typeof value === 'object') {
    if (value === null) {
      ctx.json(null);
      return;
    }
    const ctor = value.constructor;
    if (ctor === Array || (ctor === Object && (value as { pipe?: unknown }).pipe === undefined)) {
      ctx.json(value);
      return;
    }
    if (value instanceof Response) return adoptResponse(ctx, value);
    if (isBinaryOrStream(value)) {
      ctx.send(value);
      return;
    }
    ctx.json(value);
    return;
  }

  if (typeof value === 'string') {
    ctx.send(value);
    return;
  }
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    typeof value === 'symbol'
  ) {
    ctx.send(String(value));
    return;
  }
  ctx.json(value);
}

function adoptResponse(ctx: Context, response: Response): void | Promise<void> {
  const adoptFast = (ctx as unknown as { _adoptWebResponse?: (res: Response) => boolean })
    ._adoptWebResponse;
  if (adoptFast?.call(ctx, response)) return;

  ctx.status = response.status;

  const cookies: string[] = [];
  const hasGetSetCookie = typeof response.headers.getSetCookie === 'function';
  if (hasGetSetCookie) {
    cookies.push(...response.headers.getSetCookie());
  }
  response.headers.forEach((value, name) => {
    if (name.toLowerCase() === 'set-cookie') {
      if (!hasGetSetCookie) cookies.push(value);
      return;
    }
    const normalizedName = name.toLowerCase();
    if (
      normalizedName === 'content-encoding' ||
      normalizedName === 'content-length' ||
      normalizedName === 'transfer-encoding'
    )
      return;
    ctx.set(name, value);
  });
  if (cookies.length > 0) ctx.set('set-cookie', cookies);

  if (response.body === null) {
    ctx.send(null);
    return;
  }
  return response.arrayBuffer().then((buffer) => {
    ctx.send(new Uint8Array(buffer));
  });
}

function isBinaryOrStream(value: unknown): value is BinaryOrStream {
  return (
    value instanceof Uint8Array ||
    value instanceof ArrayBuffer ||
    value instanceof ReadableStream ||
    isNodeReadable(value)
  );
}

export { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
