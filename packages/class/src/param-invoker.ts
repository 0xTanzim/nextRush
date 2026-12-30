import type { RouteScopedResolver } from '@nextrush/di';
import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { finishPlain } from './response-settler.js';
import { BODY_READER, type ParamDescriptor, type RouteContext, type RouteHandler } from './types.js';
import { validated } from './validation.js';

type SyncExtractor = (ctx: RouteContext) => unknown;
type InvokeFn = (controller: object, ctx: RouteContext) => unknown;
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
const VALIDATED_HEADERS_EXTRACTOR: SyncExtractor = (ctx) => validated(ctx).headers;

const isDeniedKey = isForbiddenProtoKey;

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

function readOwnValue(obj: unknown, key: string): unknown {
  if (typeof obj !== 'object' || obj === null || !Object.hasOwn(obj, key)) return undefined;
  return (obj as Record<string, unknown>)[key];
}

export type ValidatedParamTarget = 'body' | 'query' | 'params' | 'headers';

export function createValidatedFieldReader(
  target: ValidatedParamTarget,
  key: string,
): (_data: unknown, ctx: RouteContext) => unknown {
  if (isDeniedKey(key)) return () => undefined;
  if (target === 'headers') {
    const lowerKey = key.toLowerCase();
    return (_data, ctx) => {
      const bag = ctx.state.validated as { headers?: unknown } | undefined;
      const obj = bag?.headers;
      if (typeof obj !== 'object' || obj === null) return undefined;
      if (Object.hasOwn(obj, key)) return (obj as Record<string, unknown>)[key];
      if (lowerKey !== key && Object.hasOwn(obj, lowerKey)) {
        return (obj as Record<string, unknown>)[lowerKey];
      }
      return undefined;
    };
  }
  return (_data, ctx) => {
    const bag = ctx.state.validated as Partial<Record<ValidatedParamTarget, unknown>> | undefined;
    return bag !== undefined ? readOwnValue(bag[target], key) : undefined;
  };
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
          typeof ctx.get === 'function' ? ctx.get(lowerKey) : extractOwnKey(ctx.headers, lowerKey);
      }
      return HEADERS_EXTRACTOR;
    case 'validated':
      if (desc.key === 'body') return VALIDATED_BODY_EXTRACTOR;
      if (desc.key === 'query') return VALIDATED_QUERY_EXTRACTOR;
      if (desc.key === 'params') return VALIDATED_PARAMS_EXTRACTOR;
      if (desc.key === 'headers') return VALIDATED_HEADERS_EXTRACTOR;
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

function buildSingleSyncArgReader(
  p0: ParamDescriptor,
): ((ctx: RouteContext) => unknown) | null {
  if (p0.source === 'validated') {
    if (p0.key === 'body') {
      return (ctx) => {
        const bag = ctx.state.validated as { body?: unknown } | undefined;
        return bag !== undefined ? bag.body : undefined;
      };
    }
    if (p0.key === 'query') {
      return (ctx) => {
        const bag = ctx.state.validated as { query?: unknown } | undefined;
        return bag !== undefined ? bag.query : undefined;
      };
    }
    if (p0.key === 'params') {
      return (ctx) => {
        const bag = ctx.state.validated as { params?: unknown } | undefined;
        return bag !== undefined ? bag.params : undefined;
      };
    }
    if (p0.key === 'headers') {
      return (ctx) => {
        const bag = ctx.state.validated as { headers?: unknown } | undefined;
        return bag !== undefined ? bag.headers : undefined;
      };
    }
    return validated;
  }
  if (p0.source === 'header') {
    if (p0.key !== undefined) {
      const lowerKey = p0.key.toLowerCase();
      return (ctx) =>
        typeof ctx.get === 'function' ? ctx.get(lowerKey) : extractOwnKey(ctx.headers, lowerKey);
    }
    return (ctx) => ctx.headers;
  }
  if (p0.source === 'custom') {
    const fn = p0.customFn!;
    const data = p0.customData;
    return (ctx) => fn(data, ctx);
  }
  return null;
}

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
    const singleArgReader = buildSingleSyncArgReader(p0);
    if (singleArgReader !== null) {
      return (ctrl, ctx) => methodFn.call(ctrl, singleArgReader(ctx));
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
    const [e0, e1, e2, e3, e4, e5, e6, e7] = extractors;
    switch (slotCount) {
      case 1:
        return (ctrl, ctx) => methodFn.call(ctrl, e0!(ctx));
      case 2:
        return (ctrl, ctx) => methodFn.call(ctrl, e0!(ctx), e1!(ctx));
      case 3:
        return (ctrl, ctx) => methodFn.call(ctrl, e0!(ctx), e1!(ctx), e2!(ctx));
      case 4:
        return (ctrl, ctx) => methodFn.call(ctrl, e0!(ctx), e1!(ctx), e2!(ctx), e3!(ctx));
      case 5:
        return (ctrl, ctx) => methodFn.call(ctrl, e0!(ctx), e1!(ctx), e2!(ctx), e3!(ctx), e4!(ctx));
      case 6:
        return (ctrl, ctx) =>
          methodFn.call(ctrl, e0!(ctx), e1!(ctx), e2!(ctx), e3!(ctx), e4!(ctx), e5!(ctx));
      case 7:
        return (ctrl, ctx) =>
          methodFn.call(ctrl, e0!(ctx), e1!(ctx), e2!(ctx), e3!(ctx), e4!(ctx), e5!(ctx), e6!(ctx));
      case 8:
        return (ctrl, ctx) =>
          methodFn.call(
            ctrl,
            e0!(ctx),
            e1!(ctx),
            e2!(ctx),
            e3!(ctx),
            e4!(ctx),
            e5!(ctx),
            e6!(ctx),
            e7!(ctx),
          );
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
      const singleArgReader = buildSingleSyncArgReader(p0);
      if (singleArgReader !== null) {
        return (ctx) => protoMethod.call(singletonController, singleArgReader(ctx));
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
        const e0: SyncExtractor = isDeniedKey(k0)
          ? UNDEFINED_EXTRACTOR
          : isUnshadowedPlainKey(k0)
            ? (ctx) => extractUnshadowedKey(ctx.params, k0)
            : (ctx) => extractSafeOwnKey(ctx.params, k0);
        if (p1.source === 'validated' && p1.key === 'body') {
          return (ctx) => {
            const bag = ctx.state.validated as { body?: unknown } | undefined;
            return protoMethod.call(
              singletonController,
              e0(ctx),
              bag !== undefined ? bag.body : undefined,
            );
          };
        }
        if (p1.source === 'body' && p1.key === undefined) {
          return (ctx) => {
            const raw = ctx[BODY_READER] === undefined ? ctx.body : undefined;
            if (raw !== undefined) return protoMethod.call(singletonController, e0(ctx), raw);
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
            return protoMethod.call(singletonController, e0(ctx), undefined);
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
        const hKey = p2.key.toLowerCase();
        const e0: SyncExtractor = isDeniedKey(k0)
          ? UNDEFINED_EXTRACTOR
          : isUnshadowedPlainKey(k0)
            ? (ctx) => extractUnshadowedKey(ctx.params, k0)
            : (ctx) => extractSafeOwnKey(ctx.params, k0);
        const e2: SyncExtractor = (ctx) =>
          typeof ctx.get === 'function' ? ctx.get(hKey) : extractOwnKey(ctx.headers, hKey);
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
          const hVal =
            typeof ctx.get === 'function' ? ctx.get(hKey) : extractOwnKey(ctx.headers, hKey);
          const bVal = bKey === undefined ? raw : extractBodyKey(raw, bKey);
          return protoMethod.call(singletonController, e0(ctx), bVal, hVal);
        };
      }
    }
    if (params.length >= 4 && params.length <= 6) {
      let maxIdx = -1;
      let hasBody = false;
      for (const p of params) {
        if (p.source === 'body') {
          hasBody = true;
          break;
        }
        if (p.index > maxIdx) maxIdx = p.index;
      }
      if (!hasBody && maxIdx >= 3 && maxIdx < 6) {
        const slotCount = maxIdx + 1;
        const ex = new Array<SyncExtractor>(slotCount);
        for (let i = 0; i < slotCount; i++) ex[i] = UNDEFINED_EXTRACTOR;
        for (const p of params) {
          if (p.index >= 0) ex[p.index] = buildSyncParamExtractor(p);
        }
        const [e0, e1, e2, e3, e4, e5] = ex;
        if (slotCount === 4) {
          return (ctx) =>
            protoMethod.call(singletonController, e0!(ctx), e1!(ctx), e2!(ctx), e3!(ctx));
        }
        if (slotCount === 5) {
          return (ctx) =>
            protoMethod.call(singletonController, e0!(ctx), e1!(ctx), e2!(ctx), e3!(ctx), e4!(ctx));
        }
        return (ctx) =>
          protoMethod.call(
            singletonController,
            e0!(ctx),
            e1!(ctx),
            e2!(ctx),
            e3!(ctx),
            e4!(ctx),
            e5!(ctx),
          );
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

export function wrapSelfSettlingHandler(action: (ctx: RouteContext) => unknown): RouteHandler {
  return (ctx) => finishPlain(ctx, action(ctx));
}
