import type { Context, ResponseBody } from '@nextrush/types';
import { HeaderValidationError } from '@nextrush/errors';
import { assertHeaderSafe as assertHeaderSafeCodec } from '@nextrush/http-codec/http';
import {
  GET_RESPONSE_HEADER_KEY,
  OUTGOING_RESPONSE,
  REMOVE_RESPONSE_HEADER_KEY,
} from '@nextrush/http-codec/symbols';
import { UnsupportedExpressApiError } from './errors';
import { serializeCookie, type ExpressCookieOptions } from './cookie-serialize';
import { isUnsupportedResponseApi, RESPONSE_OVERLAY } from './surface';
import { isSafeStateKey, projectState } from './state';

const createHeaderValidationError = (_kind: 'field' | 'value', message: string): Error =>
  new HeaderValidationError(message);

function assertHeaderSafe(name: string, value: string | number | readonly string[]): void {
  assertHeaderSafeCodec(name, value, createHeaderValidationError);
}

interface NodeRes {
  statusCode?: number;
  setHeader?: (name: string, value: unknown) => void;
  getHeader?: (name: string) => unknown;
  removeHeader?: (name: string) => void;
  end?: (...args: unknown[]) => unknown;
  write?: (...args: unknown[]) => boolean;
  writeHead?: (...args: unknown[]) => unknown;
  headersSent?: boolean;
  [key: string]: unknown;
}

interface ResponseProxyDeps {
  ctx: Context;
  rawRes: NodeRes;
  onTerminal: () => void;
}

function toHeaderString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value === 'object' && value !== null && typeof (value as { toString?: unknown }).toString === 'function') {
    return (value as { toString: () => string }).toString();
  }
  return '';
}

function coerceHeaderValue(value: unknown): string | string[] | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) {
    return (value as unknown[]).filter((item) => item !== undefined).map(toHeaderString);
  }
  return toHeaderString(value);
}

function collectWriteHeadEntries(maybeHeaders: unknown): [string, string | string[]][] {
  const entries: [string, string | string[]][] = [];
  if (typeof maybeHeaders !== 'object' || maybeHeaders === null) {
    return entries;
  }
  if (Array.isArray(maybeHeaders)) {
    const rawArray = maybeHeaders as unknown[];
    if (rawArray.length > 0 && Array.isArray(rawArray[0])) {
      for (const item of rawArray) {
        if (!Array.isArray(item) || item.length < 2) continue;
        const name = String(item[0]);
        const coerced = coerceHeaderValue(item[1]);
        if (coerced === undefined) continue;
        assertHeaderSafe(name, coerced);
        entries.push([name, coerced]);
      }
      return entries;
    }
    for (let i = 0; i + 1 < rawArray.length; i += 2) {
      const name = String(rawArray[i]);
      const coerced = coerceHeaderValue(rawArray[i + 1]);
      if (coerced === undefined) continue;
      assertHeaderSafe(name, coerced);
      entries.push([name, coerced]);
    }
    return entries;
  }
  for (const [name, value] of Object.entries(maybeHeaders as Record<string, unknown>)) {
    const coerced = coerceHeaderValue(value);
    if (coerced === undefined) continue;
    assertHeaderSafe(name, coerced);
    entries.push([name, coerced]);
  }
  return entries;
}

interface OutgoingHeaderSource {
  readonly contentType?: string;
  extraHeaders?: () => readonly (readonly [string, string])[] | undefined;
}

export function createResponseProxy(deps: ResponseProxyDeps): unknown {
  const { ctx, rawRes, onTerminal } = deps;
  const target = rawRes as Record<string | symbol, unknown>;

  let pendingHeaders: Map<string, { name: string; value: unknown }> | undefined;
  const ensurePendingHeaders = (): Map<string, { name: string; value: unknown }> => {
    pendingHeaders ??= new Map<string, { name: string; value: unknown }>();
    return pendingHeaders;
  };
  let statusExplicit = false;
  let writeHeadCalled = false;

  const flushPendingHeaders = (skipLower?: Set<string>): void => {
    if (rawRes.headersSent === true) return;
    if (statusExplicit) {
      rawRes.statusCode = ctx.status;
    }
    if (typeof rawRes.setHeader !== 'function') return;

    const outgoing = (ctx as unknown as Record<symbol, OutgoingHeaderSource | undefined>)[
      OUTGOING_RESPONSE
    ];
    if (outgoing !== undefined) {
      const grouped = new Map<string, { name: string; value: string | string[] }>();
      if (typeof outgoing.extraHeaders === 'function') {
        const entries = outgoing.extraHeaders();
        if (entries !== undefined) {
          for (const [name, value] of entries) {
            const lower = name.toLowerCase();
            if (skipLower?.has(lower) || pendingHeaders?.has(lower)) continue;
            const existing = grouped.get(lower);
            if (existing === undefined) {
              grouped.set(lower, { name, value });
            } else if (Array.isArray(existing.value)) {
              existing.value.push(value);
            } else {
              existing.value = [existing.value, value];
            }
          }
        }
      }
      if (
        typeof outgoing.contentType === 'string' &&
        !skipLower?.has('content-type') &&
        !pendingHeaders?.has('content-type') &&
        !grouped.has('content-type')
      ) {
        rawRes.setHeader('Content-Type', outgoing.contentType);
      }
      for (const entry of grouped.values()) {
        rawRes.setHeader(entry.name, entry.value);
      }
    }

    if (pendingHeaders === undefined) return;
    for (const [lower, entry] of pendingHeaders) {
      if (skipLower?.has(lower)) continue;
      rawRes.setHeader(entry.name, entry.value);
    }
  };

  // Capture the prototype method UNBOUND; the assert-wrap applies it with the
  // caller's `this` at call time. Binding here would break the
  // `own !== origWriteHead` identity check in `resolveWriteHead`.
  const origWriteHead = typeof rawRes.writeHead === 'function'
    ? rawRes.writeHead
    : function writeHeadFallback(..._args: unknown[]): unknown {
        return undefined;
      };

  const assertWriteHead = function writeHeadWrap(this: unknown, ...args: unknown[]): unknown {
    const maybeHeaders =
      typeof args[1] === 'object' && args[1] !== null ? args[1] : args[2];
    const entries = collectWriteHeadEntries(maybeHeaders);

    if (typeof args[0] === 'number' && Number.isInteger(args[0])) {
      ctx.status = args[0];
      statusExplicit = true;
    }

    const overrideLower = entries.length > 0 ? new Set<string>() : undefined;
    for (const [name, value] of entries) {
      overrideLower?.add(name.toLowerCase());
      ctx.set(name, value);
    }

    flushPendingHeaders(overrideLower);
    writeHeadCalled = true;
    const receiver = this === holder.value ? rawRes : this;
    const result = Reflect.apply(origWriteHead, receiver, args);
    return result === rawRes ? holder.value : result;
  };

  const locals = Object.create(null) as Record<string, unknown>;

  const holder: { value: unknown } = { value: undefined };

  let cachedCustomWriteHead: ((...args: unknown[]) => unknown) | undefined;
  let cachedWrappedWriteHead: ((...args: unknown[]) => unknown) | undefined;

  function resolveWriteHead(): unknown {
    const own = target.writeHead;
    if (typeof own === 'function' && own !== origWriteHead && own !== assertWriteHead) {
      if (own === cachedWrappedWriteHead) {
        return cachedWrappedWriteHead;
      }
      if (own !== cachedCustomWriteHead) {
        cachedCustomWriteHead = own as (...args: unknown[]) => unknown;
        // Wrap reassigned writeHead so middleware wrappers (e.g. on-headers)
        // cannot bypass header injection checks.
        cachedWrappedWriteHead = function wrappedCustomWriteHead(
          this: unknown,
          ...args: unknown[]
        ): unknown {
          const maybeHeaders =
            typeof args[1] === 'object' && args[1] !== null ? args[1] : args[2];
          collectWriteHeadEntries(maybeHeaders);
          const result = Reflect.apply(own as (...a: unknown[]) => unknown, this, args);
          return result === rawRes ? holder.value : result;
        };
      }
      return cachedWrappedWriteHead;
    }
    return assertWriteHead;
  }

  const resStatus = (code: number): unknown => {
    ctx.status = code;
    statusExplicit = true;
    return holder.value;
  };
  const resSetHeader = (field: string, value: unknown): unknown => {
    ctx.set(field, value as string | number | string[]);
    (pendingHeaders ??= new Map()).set(field.toLowerCase(), { name: field, value });
    return holder.value;
  };
  const resGetHeader = (field: string): unknown => {
    const getter = (ctx as unknown as Record<symbol, ((f: string) => unknown) | undefined>)[
      GET_RESPONSE_HEADER_KEY
    ];
    if (typeof getter === 'function') {
      return getter.call(ctx, field);
    }
    return typeof rawRes.getHeader === 'function' ? rawRes.getHeader(field) : ctx.get(field);
  };
  const resRemoveHeader = (field: string): unknown => {
    pendingHeaders?.delete(field.toLowerCase());
    const remover = (ctx as unknown as Record<symbol, ((f: string) => void) | undefined>)[
      REMOVE_RESPONSE_HEADER_KEY
    ];
    if (typeof remover === 'function') {
      remover.call(ctx, field);
    } else {
      rawRes.removeHeader?.(field);
    }
    return holder.value;
  };
  const resSend = (body: ResponseBody): unknown => {
    ctx.send(body);
    onTerminal();
    return holder.value;
  };
  const resJson = (body: unknown): unknown => {
    ctx.json(body);
    onTerminal();
    return holder.value;
  };
  const resWrite = (...args: unknown[]): unknown => {
    if (!writeHeadCalled) {
      flushPendingHeaders();
    }
    return Reflect.apply(rawRes.write as (...a: unknown[]) => unknown, rawRes, args);
  };
  const resEnd = (...args: unknown[]): unknown => {
    if (!writeHeadCalled) {
      flushPendingHeaders();
    }
    const result = Reflect.apply(rawRes.end as (...a: unknown[]) => unknown, rawRes, args);
    onTerminal();
    return result;
  };
  const resRedirect = (a: unknown, b?: unknown): unknown => {
    if (typeof a === 'number') {
      ctx.redirect(String(b), a);
    } else {
      ctx.redirect(String(a), typeof b === 'number' ? b : undefined);
    }
    onTerminal();
    return holder.value;
  };
  const resCookie = (name: string, value: string, options?: ExpressCookieOptions): unknown => {
    const serialized = serializeCookie(name, value, options);
    const store = ensurePendingHeaders();
    let existing = store.get('set-cookie');
    if (existing === undefined) {
      const outgoing = (ctx as unknown as Record<symbol, OutgoingHeaderSource | undefined>)[
        OUTGOING_RESPONSE
      ];
      if (outgoing !== undefined && typeof outgoing.extraHeaders === 'function') {
        const stagedCookies: string[] = [];
        for (const [hName, hVal] of outgoing.extraHeaders() ?? []) {
          if (hName.toLowerCase() === 'set-cookie') stagedCookies.push(hVal);
        }
        if (stagedCookies.length === 1) {
          existing = { name: 'Set-Cookie', value: stagedCookies[0]! };
        } else if (stagedCookies.length > 1) {
          existing = { name: 'Set-Cookie', value: stagedCookies };
        }
      }
    }
    ctx.set('Set-Cookie', serialized);
    if (existing === undefined) {
      store.set('set-cookie', { name: 'Set-Cookie', value: serialized });
    } else if (Array.isArray(existing.value)) {
      store.set('set-cookie', {
        name: 'Set-Cookie',
        value: [...(existing.value as unknown[]).map(toHeaderString), serialized],
      });
    } else {
      store.set('set-cookie', { name: 'Set-Cookie', value: [toHeaderString(existing.value), serialized] });
    }
    return holder.value;
  };

  holder.value = new Proxy(target, {
    get(_t, key: string | symbol, receiver) {
      switch (key) {
        case 'status':
          return resStatus;
        case 'statusCode':
          return ctx.status;
        case 'set':
        case 'setHeader':
          return resSetHeader;
        case 'get':
        case 'getHeader':
          return resGetHeader;
        case 'removeHeader':
          return resRemoveHeader;
        case 'send':
          return resSend;
        case 'json':
          return resJson;
        case 'write':
          return typeof rawRes.write === 'function' ? resWrite : undefined;
        case 'end':
          return resEnd;
        case 'redirect':
          return resRedirect;
        case 'cookie':
          return resCookie;
        case 'headersSent':
          return rawRes.headersSent === true;
        case 'locals':
          return locals;
        case 'writeHead':
          return resolveWriteHead();
        default:
          break;
      }

      if (isUnsupportedResponseApi(key)) {
        throw new UnsupportedExpressApiError(String(key));
      }

      if (Reflect.has(target, key)) {
        return Reflect.get(target, key, receiver);
      }

      return undefined;
    },

    set(_t, key: string | symbol, value: unknown, receiver): boolean {
      if (!isSafeStateKey(key)) {
        return true;
      }

      switch (key) {
        case 'statusCode':
          ctx.status = Number(value);
          statusExplicit = true;
          return true;
        case 'writeHead':
          // `on-headers` assigns its own wrap; pass through to the real target.
          return Reflect.set(target, key, value);
        default:
          break;
      }

      if (isUnsupportedResponseApi(key)) {
        throw new UnsupportedExpressApiError(String(key));
      }

      if (Reflect.has(target, key)) {
        return Reflect.set(target, key, value, receiver);
      }

      projectState(ctx, key, value);
      return true;
    },

    has(_t, key: string | symbol): boolean {
      if (RESPONSE_OVERLAY.has(key)) return true;
      if (Reflect.has(target, key)) return true;
      return isSafeStateKey(key) && key in (ctx.state as Record<string | symbol, unknown>);
    },

    ownKeys(_t): (string | symbol)[] {
      return Reflect.ownKeys(target);
    },

    getPrototypeOf(_t): object | null {
      return Object.getPrototypeOf(target) as object | null;
    },

    setPrototypeOf(): boolean {
      return false;
    },

    defineProperty(_t, key: string | symbol, desc: PropertyDescriptor): boolean {
      if (!isSafeStateKey(key)) {
        return false;
      }
      if (isUnsupportedResponseApi(key)) {
        throw new UnsupportedExpressApiError(String(key));
      }
      switch (key) {
        case 'statusCode':
          ctx.status = Number(desc.value);
          statusExplicit = true;
          return true;
        case 'writeHead':
          return Reflect.set(target, key, desc.value);
        default:
          break;
      }
      return Reflect.defineProperty(target, key, desc);
    },
  });

  return holder.value;
}
