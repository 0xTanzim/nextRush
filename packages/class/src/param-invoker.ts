import type { RouteScopedResolver } from '@nextrush/di';
import { finishPlain } from './response-settler.js';
import { BODY_READER, type ParamDescriptor, type RouteContext, type RouteHandler } from './types.js';
import { validated } from './validation.js';

export type SyncExtractor = (ctx: RouteContext) => unknown;
export type InvokeFn = (controller: object, ctx: RouteContext) => unknown;
export type PipelineFn = (ctx: RouteContext, slots?: unknown[]) => unknown;
export type MethodFn = (...args: unknown[]) => unknown;

const UNDEFINED_EXTRACTOR: SyncExtractor = () => undefined;
const CTX_EXTRACTOR: SyncExtractor = (ctx) => ctx;
const PARAMS_EXTRACTOR: SyncExtractor = (ctx) => ctx.params;
const QUERY_EXTRACTOR: SyncExtractor = (ctx) => ctx.query;
const HEADERS_EXTRACTOR: SyncExtractor = (ctx) => ctx.headers;
const VALIDATED_EXTRACTOR: SyncExtractor = (ctx) => validated(ctx);
const VALIDATED_BODY_EXTRACTOR: SyncExtractor = (ctx) => validated(ctx).body;
const VALIDATED_QUERY_EXTRACTOR: SyncExtractor = (ctx) => validated(ctx).query;
const VALIDATED_PARAMS_EXTRACTOR: SyncExtractor = (ctx) => validated(ctx).params;

function isDeniedKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

function isUnshadowedPlainKey(key: string): boolean {
  return !isDeniedKey(key) && !(key in Object.prototype);
}

function extractUnshadowedKey(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null
    ? (obj as Record<string, unknown>)[key]
    : undefined;
}

function extractSafeOwnKey(obj: unknown, key: string): unknown {
  if (typeof obj !== 'object' || obj === null) return undefined;
  const val = (obj as Record<string, unknown>)[key];
  return val !== undefined && Object.hasOwn(obj, key) ? val : undefined;
}

function extractOwnKey(obj: unknown, key: string): unknown {
  if (isDeniedKey(key)) return undefined;
  return extractSafeOwnKey(obj, key);
}

function extractBodyKey(raw: unknown, key: string): unknown {
  return extractOwnKey(raw, key);
}

function extractBodyArg(raw: unknown, key: string | undefined): unknown {
  if (key === undefined) return raw;
  return extractBodyKey(raw, key);
}

function finishBodyCall1(
  promise: Promise<unknown>,
  ctrl: object,
  methodFn: MethodFn,
  key: string | undefined,
): Promise<unknown> {
  return promise.then((parsed) => methodFn.call(ctrl, extractBodyArg(parsed, key)));
}

function finishBodyCall2(
  promise: Promise<unknown>,
  ctrl: object,
  ctx: RouteContext,
  methodFn: MethodFn,
  isBody0: boolean,
  key0: string | undefined,
  e0: SyncExtractor,
  isBody1: boolean,
  key1: string | undefined,
  e1: SyncExtractor,
): Promise<unknown> {
  return promise.then((parsed) =>
    methodFn.call(
      ctrl,
      isBody0 ? extractBodyArg(parsed, key0) : e0(ctx),
      isBody1 ? extractBodyArg(parsed, key1) : e1(ctx),
    ),
  );
}

function finishBodyCall3(
  promise: Promise<unknown>,
  ctrl: object,
  ctx: RouteContext,
  methodFn: MethodFn,
  isBody0: boolean,
  key0: string | undefined,
  e0: SyncExtractor,
  isBody1: boolean,
  key1: string | undefined,
  e1: SyncExtractor,
  isBody2: boolean,
  key2: string | undefined,
  e2: SyncExtractor,
): Promise<unknown> {
  return promise.then((parsed) =>
    methodFn.call(
      ctrl,
      isBody0 ? extractBodyArg(parsed, key0) : e0(ctx),
      isBody1 ? extractBodyArg(parsed, key1) : e1(ctx),
      isBody2 ? extractBodyArg(parsed, key2) : e2(ctx),
    ),
  );
}

function finishBodyCallMulti(
  promise: Promise<unknown>,
  ctrl: object,
  ctx: RouteContext,
  methodFn: MethodFn,
  extractors: readonly SyncExtractor[],
  bodyIndices: readonly number[],
  bodyKeys: readonly (string | undefined)[],
  slotCount: number,
): Promise<unknown> {
  return promise.then((parsed) => {
    const args = new Array<unknown>(slotCount);
    for (let i = 0; i < slotCount; i++) {
      args[i] = extractors[i]!(ctx);
    }
    for (let i = 0; i < bodyIndices.length; i++) {
      const idx = bodyIndices[i]!;
      args[idx] = extractBodyArg(parsed, bodyKeys[i]);
    }
    return methodFn.apply(ctrl, args);
  });
}

export function buildSyncParamExtractor(desc: ParamDescriptor): SyncExtractor {
  switch (desc.source) {
    case 'ctx':
      return CTX_EXTRACTOR;
    case 'param':
      if (desc.key !== undefined) {
        if (isDeniedKey(desc.key)) return UNDEFINED_EXTRACTOR;
        const key = desc.key;
        return isUnshadowedPlainKey(key)
          ? (ctx) => extractUnshadowedKey(ctx.params, key)
          : (ctx) => extractSafeOwnKey(ctx.params, key);
      }
      return PARAMS_EXTRACTOR;
    case 'query':
      if (desc.key !== undefined) {
        if (isDeniedKey(desc.key)) return UNDEFINED_EXTRACTOR;
        const key = desc.key;
        return isUnshadowedPlainKey(key)
          ? (ctx) => extractUnshadowedKey(ctx.query, key)
          : (ctx) => extractSafeOwnKey(ctx.query, key);
      }
      return QUERY_EXTRACTOR;
    case 'header':
      if (desc.key !== undefined) {
        const lowerKey = desc.key.toLowerCase();
        return (ctx) =>
          typeof ctx.get === 'function' ? ctx.get(lowerKey) : ctx.headers[lowerKey];
      }
      return HEADERS_EXTRACTOR;
    case 'validated':
      if (desc.key === 'body') return VALIDATED_BODY_EXTRACTOR;
      if (desc.key === 'query') return VALIDATED_QUERY_EXTRACTOR;
      if (desc.key === 'params') return VALIDATED_PARAMS_EXTRACTOR;
      return VALIDATED_EXTRACTOR;
    case 'custom': {
      const fn = desc.customFn!;
      const data = desc.customData;
      return (ctx) => fn(data, ctx);
    }
    case 'body':
      return UNDEFINED_EXTRACTOR;
  }
}

/**
 * Boot-compiles a register-direct method invoker (zero `args[]` heap allocation
 * for 0..4 non-body params AND 1..3 `@Body(...)` params).
 * For single-`@Body` 2-param & 3-param REST routes (`PATCH /:id`, `PUT /:id`),
 * `bodyIdx` and `bodyKey` are specialized ONCE at boot (0 runtime `isBody ? :` branches!).
 */
export function buildMethodInvoker(
  methodFn: MethodFn,
  params: readonly ParamDescriptor[],
): InvokeFn {
  if (params.length === 0) {
    if (methodFn.length === 0) {
      return (ctrl) => methodFn.call(ctrl);
    }
    return (ctrl, ctx) => methodFn.call(ctrl, ctx);
  }

  let maxIndex = 0;
  const bodyIndices: number[] = [];
  const bodyKeys: (string | undefined)[] = [];

  for (const p of params) {
    if (p.index > maxIndex) maxIndex = p.index;
    if (p.source === 'body') {
      bodyIndices.push(p.index);
      bodyKeys.push(p.key);
    }
  }

  const slotCount = maxIndex + 1;

  if (slotCount === 1 && params.length === 1) {
    const p0 = params[0]!;
    if (p0.source === 'param') {
      if (p0.key !== undefined) {
        if (isDeniedKey(p0.key)) return (ctrl) => methodFn.call(ctrl, undefined);
        const k = p0.key;
        return isUnshadowedPlainKey(k)
          ? (ctrl, ctx) => methodFn.call(ctrl, extractUnshadowedKey(ctx.params, k))
          : (ctrl, ctx) => methodFn.call(ctrl, extractSafeOwnKey(ctx.params, k));
      }
      return (ctrl, ctx) => methodFn.call(ctrl, ctx.params);
    }
    if (p0.source === 'query') {
      if (p0.key !== undefined) {
        if (isDeniedKey(p0.key)) return (ctrl) => methodFn.call(ctrl, undefined);
        const k = p0.key;
        return isUnshadowedPlainKey(k)
          ? (ctrl, ctx) => methodFn.call(ctrl, extractUnshadowedKey(ctx.query, k))
          : (ctrl, ctx) => methodFn.call(ctrl, extractSafeOwnKey(ctx.query, k));
      }
      return (ctrl, ctx) => methodFn.call(ctrl, ctx.query);
    }
    if (p0.source === 'ctx') {
      return (ctrl, ctx) => methodFn.call(ctrl, ctx);
    }
    if (p0.source === 'validated') {
      if (p0.key === 'body') {
        return (ctrl, ctx) => {
          const bag = ctx.state.validated as { body?: unknown } | undefined;
          return methodFn.call(ctrl, bag !== undefined ? bag.body : undefined);
        };
      }
      if (p0.key === 'query') {
        return (ctrl, ctx) => {
          const bag = ctx.state.validated as { query?: unknown } | undefined;
          return methodFn.call(ctrl, bag !== undefined ? bag.query : undefined);
        };
      }
      if (p0.key === 'params') {
        return (ctrl, ctx) => {
          const bag = ctx.state.validated as { params?: unknown } | undefined;
          return methodFn.call(ctrl, bag !== undefined ? bag.params : undefined);
        };
      }
      return (ctrl, ctx) => methodFn.call(ctrl, validated(ctx));
    }
    if (p0.source === 'header') {
      if (p0.key !== undefined) {
        const lowerKey = p0.key.toLowerCase();
        return (ctrl, ctx) =>
          methodFn.call(
            ctrl,
            typeof ctx.get === 'function' ? ctx.get(lowerKey) : ctx.headers[lowerKey],
          );
      }
      return (ctrl, ctx) => methodFn.call(ctrl, ctx.headers);
    }
    if (p0.source === 'custom') {
      const fn = p0.customFn!;
      const data = p0.customData;
      return (ctrl, ctx) => methodFn.call(ctrl, fn(data, ctx));
    }
    const k = p0.key;
    if (k === undefined) {
      return (ctrl, ctx) => {
        const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
        if (raw !== undefined) return methodFn.call(ctrl, raw);
        if (typeof ctx.readBody === 'function') {
          return finishBodyCall1(ctx.readBody(), ctrl, methodFn, undefined);
        }
        return methodFn.call(ctrl, undefined);
      };
    }
    return (ctrl, ctx) => {
      const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
      if (raw !== undefined) return methodFn.call(ctrl, extractBodyKey(raw, k));
      if (typeof ctx.readBody === 'function') {
        return finishBodyCall1(ctx.readBody(), ctrl, methodFn, k);
      }
      return methodFn.call(ctrl, undefined);
    };
  }

  const extractors: SyncExtractor[] = new Array<SyncExtractor>(slotCount);
  for (let i = 0; i < slotCount; i++) {
    extractors[i] = UNDEFINED_EXTRACTOR;
  }
  for (const p of params) {
    if (p.source !== 'body') {
      extractors[p.index] = buildSyncParamExtractor(p);
    }
  }

  if (bodyIndices.length === 0) {
    switch (slotCount) {
      case 1: {
        const e0 = extractors[0]!;
        return (ctrl, ctx) => methodFn.call(ctrl, e0(ctx));
      }
      case 2: {
        const e0 = extractors[0]!;
        const e1 = extractors[1]!;
        return (ctrl, ctx) => methodFn.call(ctrl, e0(ctx), e1(ctx));
      }
      case 3: {
        const e0 = extractors[0]!;
        const e1 = extractors[1]!;
        const e2 = extractors[2]!;
        return (ctrl, ctx) => methodFn.call(ctrl, e0(ctx), e1(ctx), e2(ctx));
      }
      case 4: {
        const e0 = extractors[0]!;
        const e1 = extractors[1]!;
        const e2 = extractors[2]!;
        const e3 = extractors[3]!;
        return (ctrl, ctx) => methodFn.call(ctrl, e0(ctx), e1(ctx), e2(ctx), e3(ctx));
      }
      default:
        return (ctrl, ctx) => {
          const args = new Array<unknown>(slotCount);
          for (let i = 0; i < slotCount; i++) {
            args[i] = extractors[i]!(ctx);
          }
          return methodFn.apply(ctrl, args);
        };
    }
  }

  if (slotCount === 2) {
    const e0 = extractors[0]!;
    const e1 = extractors[1]!;
    if (bodyIndices.length === 1) {
      const bIdx = bodyIndices[0]!;
      const bKey = bodyKeys[0];
      if (bIdx === 1) {
        return (ctrl, ctx) => {
          const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
          if (raw === undefined && typeof ctx.readBody === 'function') {
            return finishBodyCall2(ctx.readBody(), ctrl, ctx, methodFn, false, undefined, e0, true, bKey, e1);
          }
          return methodFn.call(ctrl, e0(ctx), bKey === undefined ? raw : extractBodyKey(raw, bKey));
        };
      }
      return (ctrl, ctx) => {
        const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
        if (raw === undefined && typeof ctx.readBody === 'function') {
          return finishBodyCall2(ctx.readBody(), ctrl, ctx, methodFn, true, bKey, e0, false, undefined, e1);
        }
        return methodFn.call(ctrl, bKey === undefined ? raw : extractBodyKey(raw, bKey), e1(ctx));
      };
    }
    const k0 = bodyIndices[0] === 0 ? bodyKeys[0] : bodyKeys[1];
    const k1 = bodyIndices[0] === 1 ? bodyKeys[0] : bodyKeys[1];
    return (ctrl, ctx) => {
      const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
      if (raw === undefined && typeof ctx.readBody === 'function') {
        return finishBodyCall2(ctx.readBody(), ctrl, ctx, methodFn, true, k0, e0, true, k1, e1);
      }
      return methodFn.call(ctrl, extractBodyArg(raw, k0), extractBodyArg(raw, k1));
    };
  }

  if (slotCount === 3) {
    const e0 = extractors[0]!;
    const e1 = extractors[1]!;
    const e2 = extractors[2]!;
    if (bodyIndices.length === 1) {
      const bIdx = bodyIndices[0]!;
      const bKey = bodyKeys[0];
      if (bIdx === 1) {
        return (ctrl, ctx) => {
          const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
          if (raw === undefined && typeof ctx.readBody === 'function') {
            return finishBodyCall3(ctx.readBody(), ctrl, ctx, methodFn, false, undefined, e0, true, bKey, e1, false, undefined, e2);
          }
          return methodFn.call(
            ctrl,
            e0(ctx),
            bKey === undefined ? raw : extractBodyKey(raw, bKey),
            e2(ctx),
          );
        };
      }
      if (bIdx === 2) {
        return (ctrl, ctx) => {
          const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
          if (raw === undefined && typeof ctx.readBody === 'function') {
            return finishBodyCall3(ctx.readBody(), ctrl, ctx, methodFn, false, undefined, e0, false, undefined, e1, true, bKey, e2);
          }
          return methodFn.call(
            ctrl,
            e0(ctx),
            e1(ctx),
            bKey === undefined ? raw : extractBodyKey(raw, bKey),
          );
        };
      }
      return (ctrl, ctx) => {
        const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
        if (raw === undefined && typeof ctx.readBody === 'function') {
          return finishBodyCall3(ctx.readBody(), ctrl, ctx, methodFn, true, bKey, e0, false, undefined, e1, false, undefined, e2);
        }
        return methodFn.call(
          ctrl,
          bKey === undefined ? raw : extractBodyKey(raw, bKey),
          e1(ctx),
          e2(ctx),
        );
      };
    }

    let isBody0 = false;
    let key0: string | undefined;
    let isBody1 = false;
    let key1: string | undefined;
    let isBody2 = false;
    let key2: string | undefined;
    for (let i = 0; i < bodyIndices.length; i++) {
      const idx = bodyIndices[i];
      if (idx === 0) {
        isBody0 = true;
        key0 = bodyKeys[i];
      } else if (idx === 1) {
        isBody1 = true;
        key1 = bodyKeys[i];
      } else if (idx === 2) {
        isBody2 = true;
        key2 = bodyKeys[i];
      }
    }
    return (ctrl, ctx) => {
      const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
      if (raw === undefined && typeof ctx.readBody === 'function') {
        return finishBodyCall3(ctx.readBody(), ctrl, ctx, methodFn, isBody0, key0, e0, isBody1, key1, e1, isBody2, key2, e2);
      }
      return methodFn.call(
        ctrl,
        isBody0 ? extractBodyArg(raw, key0) : e0(ctx),
        isBody1 ? extractBodyArg(raw, key1) : e1(ctx),
        isBody2 ? extractBodyArg(raw, key2) : e2(ctx),
      );
    };
  }

  return (ctrl, ctx) => {
    const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
    if (raw === undefined && typeof ctx.readBody === 'function') {
      return finishBodyCallMulti(
        ctx.readBody(),
        ctrl,
        ctx,
        methodFn,
        extractors,
        bodyIndices,
        bodyKeys,
        slotCount,
      );
    }
    const args = new Array<unknown>(slotCount);
    for (let i = 0; i < slotCount; i++) {
      args[i] = extractors[i]!(ctx);
    }
    for (let i = 0; i < bodyIndices.length; i++) {
      const idx = bodyIndices[i]!;
      args[idx] = extractBodyArg(raw, bodyKeys[i]);
    }
    return methodFn.apply(ctrl, args);
  };
}

/**
 * Unified fused direct action invoker reused across ALL tiers (eliminates
 * duplicated Tier 1 vs Pipeline action specialization AND `runAction -> invokeMethod` hop).
 */
export function buildFusedAction(
  singletonController: object | undefined,
  controllerResolver: RouteScopedResolver<object> | undefined,
  protoMethod: MethodFn,
  params: readonly ParamDescriptor[],
  invokeMethod: InvokeFn,
): PipelineFn {
  if (singletonController !== undefined) {
    if (params.length === 0) {
      return protoMethod.length === 0
        ? () => protoMethod.call(singletonController)
        : (ctx) => protoMethod.call(singletonController, ctx);
    }
    if (params.length === 1 && params[0]!.index === 0) {
      const p0 = params[0]!;
      if (p0.source === 'param' && p0.key !== undefined) {
        if (isDeniedKey(p0.key)) return () => protoMethod.call(singletonController, undefined);
        const k = p0.key;
        return isUnshadowedPlainKey(k)
          ? (ctx) => protoMethod.call(singletonController, extractUnshadowedKey(ctx.params, k))
          : (ctx) => protoMethod.call(singletonController, extractSafeOwnKey(ctx.params, k));
      }
      if (p0.source === 'query' && p0.key !== undefined) {
        if (isDeniedKey(p0.key)) return () => protoMethod.call(singletonController, undefined);
        const k = p0.key;
        return isUnshadowedPlainKey(k)
          ? (ctx) => protoMethod.call(singletonController, extractUnshadowedKey(ctx.query, k))
          : (ctx) => protoMethod.call(singletonController, extractSafeOwnKey(ctx.query, k));
      }
      if (p0.source === 'ctx') {
        return (ctx) => protoMethod.call(singletonController, ctx);
      }
      if (p0.source === 'validated' && p0.key === 'body') {
        return (ctx) => {
          const bag = ctx.state.validated as { body?: unknown } | undefined;
          return protoMethod.call(singletonController, bag !== undefined ? bag.body : undefined);
        };
      }
      if (p0.source === 'body' && p0.key === undefined) {
        return (ctx) => {
          const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
          if (raw !== undefined) return protoMethod.call(singletonController, raw);
          if (typeof ctx.readBody === 'function') {
            return finishBodyCall1(ctx.readBody(), singletonController, protoMethod, undefined);
          }
          return protoMethod.call(singletonController, undefined);
        };
      }
    }
    if (params.length === 2) {
      const p0 = params[0]!.index === 0 ? params[0]! : params[1]!;
      const p1 = params[0]!.index === 0 ? params[1]! : params[0]!;
      if (p0.index === 0 && p1.index === 1 && p0.source === 'param' && p0.key !== undefined) {
        const k0 = p0.key;
        if (p1.source === 'validated' && p1.key === 'body') {
          return (ctx) => {
            const bag = ctx.state.validated as { body?: unknown } | undefined;
            return protoMethod.call(
              singletonController,
              ctx.params[k0],
              bag !== undefined ? bag.body : undefined,
            );
          };
        }
        if (p1.source === 'body' && p1.key === undefined) {
          const e0: SyncExtractor = (ctx) => ctx.params[k0];
          return (ctx) => {
            const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
            if (raw !== undefined) return protoMethod.call(singletonController, ctx.params[k0], raw);
            if (typeof ctx.readBody === 'function') {
              return finishBodyCall2(
                ctx.readBody(),
                singletonController,
                ctx,
                protoMethod,
                false,
                undefined,
                e0,
                true,
                undefined,
                UNDEFINED_EXTRACTOR,
              );
            }
            return protoMethod.call(singletonController, ctx.params[k0], undefined);
          };
        }
      }
    }
    if (params.length === 3) {
      const ordered = new Array<ParamDescriptor | undefined>(3);
      for (let i = 0; i < 3; i++) {
        const p = params[i]!;
        if (p.index >= 0 && p.index < 3) ordered[p.index] = p;
      }
      const p0 = ordered[0];
      const p1 = ordered[1];
      const p2 = ordered[2];
      if (
        p0?.source === 'param' &&
        p0.key !== undefined &&
        p1?.source === 'body' &&
        p2?.source === 'header' &&
        p2.key !== undefined
      ) {
        const k0 = p0.key;
        const bKey = p1.key;
        const fastBodyKey = bKey !== undefined && isUnshadowedPlainKey(bKey);
        const hKey = p2.key.toLowerCase();
        const e0: SyncExtractor = (ctx) => ctx.params[k0];
        const e2: SyncExtractor = (ctx) =>
          typeof ctx.get === 'function' ? ctx.get(hKey) : ctx.headers[hKey];
        return (ctx) => {
          const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
          if (raw === undefined && typeof ctx.readBody === 'function') {
            return finishBodyCall3(
              ctx.readBody(),
              singletonController,
              ctx,
              protoMethod,
              false,
              undefined,
              e0,
              true,
              bKey,
              UNDEFINED_EXTRACTOR,
              false,
              undefined,
              e2,
            );
          }
          const hVal = typeof ctx.get === 'function' ? ctx.get(hKey) : ctx.headers[hKey];
          const bVal =
            bKey === undefined
              ? raw
              : fastBodyKey
                ? extractUnshadowedKey(raw, bKey)
                : extractBodyKey(raw, bKey);
          return protoMethod.call(singletonController, ctx.params[k0], bVal, hVal);
        };
      }
    }
    if (params.length === 4) {
      const ordered = new Array<ParamDescriptor | undefined>(4);
      let hasBody = false;
      for (let i = 0; i < 4; i++) {
        const p = params[i]!;
        if (p.source === 'body') hasBody = true;
        if (p.index >= 0 && p.index < 4) ordered[p.index] = p;
      }
      if (!hasBody && ordered[0] && ordered[1] && ordered[2] && ordered[3]) {
        const e0 = buildSyncParamExtractor(ordered[0]);
        const e1 = buildSyncParamExtractor(ordered[1]);
        const e2 = buildSyncParamExtractor(ordered[2]);
        const e3 = buildSyncParamExtractor(ordered[3]);
        return (ctx) =>
          protoMethod.call(singletonController, e0(ctx), e1(ctx), e2(ctx), e3(ctx));
      }
    }
    return (ctx) => invokeMethod(singletonController, ctx);
  }

  const resolveCtrl = controllerResolver!;
  if (
    params.length === 1 &&
    params[0]!.index === 0 &&
    params[0]!.source === 'param' &&
    params[0]!.key !== undefined &&
    !isDeniedKey(params[0]!.key)
  ) {
    const k = params[0]!.key;
    return isUnshadowedPlainKey(k)
      ? (ctx, slots) =>
          protoMethod.call(resolveCtrl(slots, ctx), extractUnshadowedKey(ctx.params, k))
      : (ctx, slots) =>
          protoMethod.call(resolveCtrl(slots, ctx), extractSafeOwnKey(ctx.params, k));
  }
  return (ctx, slots) => invokeMethod(resolveCtrl(slots, ctx), ctx);
}

/**
 * Single-frame Tier 1 / Tier 2-Tree plain handler (0 wrapper hops!).
 * Directly inlines `finishPlain(ctx, ...)` for the hottest REST shapes.
 */
export function buildFusedPlainHandler(
  singletonController: object | undefined,
  controllerResolver: RouteScopedResolver<object> | undefined,
  protoMethod: MethodFn,
  params: readonly ParamDescriptor[],
  invokeMethod: InvokeFn,
): RouteHandler {
  if (singletonController !== undefined) {
    if (params.length === 0) {
      return protoMethod.length === 0
        ? (ctx) => finishPlain(ctx, protoMethod.call(singletonController))
        : (ctx) => finishPlain(ctx, protoMethod.call(singletonController, ctx));
    }
    if (params.length === 1 && params[0]!.index === 0) {
      const p0 = params[0]!;
      if (p0.source === 'param' && p0.key !== undefined) {
        if (isDeniedKey(p0.key)) {
          return (ctx) => finishPlain(ctx, protoMethod.call(singletonController, undefined));
        }
        const k = p0.key;
        return isUnshadowedPlainKey(k)
          ? (ctx) =>
              finishPlain(
                ctx,
                protoMethod.call(singletonController, extractUnshadowedKey(ctx.params, k)),
              )
          : (ctx) =>
              finishPlain(
                ctx,
                protoMethod.call(singletonController, extractSafeOwnKey(ctx.params, k)),
              );
      }
      if (p0.source === 'query' && p0.key !== undefined) {
        if (isDeniedKey(p0.key)) {
          return (ctx) => finishPlain(ctx, protoMethod.call(singletonController, undefined));
        }
        const k = p0.key;
        return isUnshadowedPlainKey(k)
          ? (ctx) =>
              finishPlain(
                ctx,
                protoMethod.call(singletonController, extractUnshadowedKey(ctx.query, k)),
              )
          : (ctx) =>
              finishPlain(
                ctx,
                protoMethod.call(singletonController, extractSafeOwnKey(ctx.query, k)),
              );
      }
      if (p0.source === 'ctx') {
        return (ctx) => finishPlain(ctx, protoMethod.call(singletonController, ctx));
      }
      if (p0.source === 'validated' && p0.key === 'body') {
        return (ctx) => {
          const bag = ctx.state.validated as { body?: unknown } | undefined;
          return finishPlain(
            ctx,
            protoMethod.call(singletonController, bag !== undefined ? bag.body : undefined),
          );
        };
      }
      if (p0.source === 'body' && p0.key === undefined) {
        return (ctx) => {
          const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
          if (raw !== undefined) return finishPlain(ctx, protoMethod.call(singletonController, raw));
          if (typeof ctx.readBody === 'function') {
            return finishPlain(
              ctx,
              finishBodyCall1(ctx.readBody(), singletonController, protoMethod, undefined),
            );
          }
          return finishPlain(ctx, protoMethod.call(singletonController, undefined));
        };
      }
    }
    if (params.length === 2) {
      const p0 = params[0]!.index === 0 ? params[0]! : params[1]!;
      const p1 = params[0]!.index === 0 ? params[1]! : params[0]!;
      if (
        p0.index === 0 &&
        p1.index === 1 &&
        p0.source === 'param' &&
        p0.key !== undefined &&
        isUnshadowedPlainKey(p0.key) &&
        p1.source === 'body' &&
        p1.key === undefined
      ) {
        const k0 = p0.key;
        const e0: SyncExtractor = (ctx) => ctx.params[k0];
        return (ctx) => {
          const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
          if (raw !== undefined) {
            return finishPlain(ctx, protoMethod.call(singletonController, ctx.params[k0], raw));
          }
          if (typeof ctx.readBody === 'function') {
            return finishPlain(
              ctx,
              finishBodyCall2(
                ctx.readBody(),
                singletonController,
                ctx,
                protoMethod,
                false,
                undefined,
                e0,
                true,
                undefined,
                UNDEFINED_EXTRACTOR,
              ),
            );
          }
          return finishPlain(ctx, protoMethod.call(singletonController, ctx.params[k0], undefined));
        };
      }
    }
    if (params.length === 3) {
      const ordered = new Array<ParamDescriptor | undefined>(3);
      for (let i = 0; i < 3; i++) {
        const p = params[i]!;
        if (p.index >= 0 && p.index < 3) ordered[p.index] = p;
      }
      const p0 = ordered[0];
      const p1 = ordered[1];
      const p2 = ordered[2];
      if (
        p0?.source === 'param' &&
        p0.key !== undefined &&
        isUnshadowedPlainKey(p0.key) &&
        p1?.source === 'body' &&
        p2?.source === 'header' &&
        p2.key !== undefined
      ) {
        const k0 = p0.key;
        const bKey = p1.key;
        const hKey = p2.key.toLowerCase();
        const e0: SyncExtractor = (ctx) => ctx.params[k0];
        const e2: SyncExtractor = (ctx) =>
          typeof ctx.get === 'function' ? ctx.get(hKey) : ctx.headers[hKey];
        if (bKey !== undefined && isUnshadowedPlainKey(bKey)) {
          return (ctx) => {
            const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
            if (raw === undefined && typeof ctx.readBody === 'function') {
              return finishPlain(
                ctx,
                finishBodyCall3(
                  ctx.readBody(),
                  singletonController,
                  ctx,
                  protoMethod,
                  false,
                  undefined,
                  e0,
                  true,
                  bKey,
                  UNDEFINED_EXTRACTOR,
                  false,
                  undefined,
                  e2,
                ),
              );
            }
            const hVal = typeof ctx.get === 'function' ? ctx.get(hKey) : ctx.headers[hKey];
            return finishPlain(
              ctx,
              protoMethod.call(
                singletonController,
                ctx.params[k0],
                extractUnshadowedKey(raw, bKey),
                hVal,
              ),
            );
          };
        }
      }
    }
    if (params.length === 4) {
      const ordered = new Array<ParamDescriptor | undefined>(4);
      for (let i = 0; i < 4; i++) {
        const p = params[i]!;
        if (p.index >= 0 && p.index < 4) ordered[p.index] = p;
      }
      const p0 = ordered[0];
      const p1 = ordered[1];
      const p2 = ordered[2];
      const p3 = ordered[3];
      if (
        p0?.source === 'param' &&
        p0.key !== undefined &&
        isUnshadowedPlainKey(p0.key) &&
        p1?.source === 'query' &&
        p1.key !== undefined &&
        isUnshadowedPlainKey(p1.key) &&
        p2?.source === 'header' &&
        p2.key !== undefined &&
        p3?.source === 'ctx'
      ) {
        const k0 = p0.key;
        const k1 = p1.key;
        const h2 = p2.key.toLowerCase();
        return (ctx) => {
          const hVal = typeof ctx.get === 'function' ? ctx.get(h2) : ctx.headers[h2];
          return finishPlain(
            ctx,
            protoMethod.call(
              singletonController,
              extractUnshadowedKey(ctx.params, k0),
              extractUnshadowedKey(ctx.query, k1),
              hVal,
              ctx,
            ),
          );
        };
      }
    }
    const runDirect = buildFusedAction(
      singletonController,
      undefined,
      protoMethod,
      params,
      invokeMethod,
    );
    return (ctx) => finishPlain(ctx, runDirect(ctx));
  }

  const resolveCtrl = controllerResolver!;
  if (
    params.length === 1 &&
    params[0]!.index === 0 &&
    params[0]!.source === 'param' &&
    params[0]!.key !== undefined &&
    !isDeniedKey(params[0]!.key)
  ) {
    const k = params[0]!.key;
    return isUnshadowedPlainKey(k)
      ? (ctx) =>
          finishPlain(ctx, protoMethod.call(resolveCtrl(undefined, ctx), extractUnshadowedKey(ctx.params, k)))
      : (ctx) =>
          finishPlain(ctx, protoMethod.call(resolveCtrl(undefined, ctx), extractSafeOwnKey(ctx.params, k)));
  }
  return (ctx) => finishPlain(ctx, invokeMethod(resolveCtrl(undefined, ctx), ctx));
}
