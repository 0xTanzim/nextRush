import { ForbiddenError, NotFoundError, UnauthorizedError, toErrorEnvelope } from '@nextrush/errors';
import { isThenable } from '@nextrush/http-codec/thenable';
import {
  GUARD_DENY_STATUS_KEY,
  StageEffects,
  TENANCY_STAGE_KEY,
  classifySecurityCapabilities,
  classifyStageEffects,
  isTenancyStage,
} from '@nextrush/stage-meta';
import type {
  Middleware as CoreMiddleware,
  SecurityCapability,
  StageEffectsMask,
} from '@nextrush/types';
import type {
  CompiledContainer,
  CompiledRoutePlan,
  Constructor,
  RouteScopedResolver,
} from '@nextrush/di';
import { getCatchErrors } from './decorators.js';
import { ClassError } from './errors.js';
import { EMPTY_METADATA_MAP, LazyGuardContext } from './guard-context.js';
import type { PipelineFn } from './param-invoker.js';
import {
  settlePlain,
  type ErrorHandlerFn,
} from './response-settler.js';
import type {
  CanActivate,
  ErrorConstructor,
  ExceptionFilter,
  FilterInput,
  GuardContext,
  GuardInput,
  Interceptor,
  InterceptorInput,
  MiddlewareFn,
  RouteContext,
} from './types.js';
import {
  VALIDATION_ABORTED,
  ValidationError,
  type CompiledValidatorFn,
  type ValidationOutcome,
} from './validation.js';

export const DEFAULT_FORBIDDEN_BODY = Object.freeze(toErrorEnvelope(new ForbiddenError()));
export const DEFAULT_UNAUTHORIZED_BODY = Object.freeze(toErrorEnvelope(new UnauthorizedError()));
export const DEFAULT_NOT_FOUND_BODY = Object.freeze(toErrorEnvelope(new NotFoundError()));

export type GuardDenyStatus = 401 | 403 | 404;

export class GuardForbiddenError extends ForbiddenError {
  constructor(message?: string) {
    super(message);
    this.name = 'GuardForbiddenError';
  }
}

export class GuardUnauthorizedError extends UnauthorizedError {
  constructor(message?: string) {
    super(message);
    this.name = 'GuardUnauthorizedError';
  }
}

export class GuardNotFoundError extends NotFoundError {
  constructor(message?: string) {
    super(message);
    this.name = 'GuardNotFoundError';
  }
}

export function denyGuardResponse(
  ctx: RouteContext,
  denyStatus: GuardDenyStatus,
  shortCircuit: boolean,
): unknown {
  if (shortCircuit) {
    return ctx.json(
      denyStatus === 401
        ? DEFAULT_UNAUTHORIZED_BODY
        : denyStatus === 404
          ? DEFAULT_NOT_FOUND_BODY
          : DEFAULT_FORBIDDEN_BODY,
      denyStatus,
    );
  }
  throw denyStatus === 401
    ? new GuardUnauthorizedError()
    : denyStatus === 404
      ? new GuardNotFoundError()
      : new GuardForbiddenError();
}

const EMPTY_SECURITY_CAPS: readonly SecurityCapability[] = Object.freeze([]);

interface GuardSecurityMeta {
  readonly effects: StageEffectsMask;
  readonly securityCapabilities: readonly SecurityCapability[];
  readonly denyStatus: GuardDenyStatus;
  readonly isTenancy?: boolean;
}

function extractGuardSecurityMeta(sources: readonly unknown[]): GuardSecurityMeta {
  let effects: StageEffectsMask = StageEffects.NONE;
  let caps: Set<SecurityCapability> | undefined;
  let explicitDenyStatus: GuardDenyStatus | undefined;
  let isTenancy = false;
  for (const source of sources) {
    if (source === undefined || source === null) continue;
    if (typeof source !== 'function' && typeof source !== 'object') continue;
    const mw = source as CoreMiddleware;
    effects |= classifyStageEffects(mw);
    const srcCaps = classifySecurityCapabilities(mw);
    if (srcCaps.length > 0) {
      caps ??= new Set();
      for (const cap of srcCaps) caps.add(cap);
    }
    const rawDeny = (source as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY];
    if (rawDeny === 401 || rawDeny === 403 || rawDeny === 404) explicitDenyStatus = rawDeny;
    if (
      isTenancyStage(source) ||
      (typeof source === 'object' && (source as Record<symbol, unknown>)[TENANCY_STAGE_KEY] === true)
    ) {
      isTenancy = true;
    }
  }
  const denyStatus: GuardDenyStatus =
    explicitDenyStatus ??
    ((effects & StageEffects.ENFORCES_AUTHN) !== 0 && (effects & StageEffects.ENFORCES_AUTHZ) === 0
      ? 401
      : 403);
  return {
    effects,
    securityCapabilities:
      caps !== undefined ? Object.freeze(Array.from(caps).sort()) : EMPTY_SECURITY_CAPS,
    denyStatus,
    isTenancy,
  };
}

type CompiledGuard = (
  guardCtx: GuardContext,
  slots?: unknown[],
  ctx?: RouteContext,
) => boolean | Promise<boolean>;

type CompiledInterceptor = (
  ctx: RouteContext,
  next: () => unknown,
  slots?: unknown[],
) => unknown;

export interface CompiledGuardEntry {
  readonly name: string;
  readonly fn: CompiledGuard;
  readonly singleton?: CanActivate;
  readonly resolver?: RouteScopedResolver<CanActivate>;
  readonly needsSlots: boolean;
  readonly effects: StageEffectsMask;
  readonly securityCapabilities: readonly SecurityCapability[];
  readonly denyStatus: GuardDenyStatus;
  readonly isTenancy?: boolean;
}

export interface CompiledInterceptorEntry {
  readonly name: string;
  readonly fn: CompiledInterceptor;
  readonly singleton?: Interceptor;
  readonly needsSlots: boolean;
}

export interface CompiledFilter {
  readonly name: string;
  readonly catchTypes: readonly ErrorConstructor[];
  readonly invoke: (error: unknown, ctx: RouteContext, slots?: unknown[]) => unknown;
  readonly needsSlots: boolean;
}

export function isGuardClass(input: GuardInput): input is Constructor<CanActivate> {
  return (
    typeof input === 'function' &&
    typeof (input.prototype as { canActivate?: unknown } | undefined)?.canActivate === 'function'
  );
}

export function isInterceptorClass(input: InterceptorInput): input is Constructor<Interceptor> {
  return (
    typeof input === 'function' &&
    typeof (input.prototype as { intercept?: unknown } | undefined)?.intercept === 'function'
  );
}

export function isFilterClass(input: FilterInput): input is Constructor<ExceptionFilter> {
  return (
    typeof input === 'function' &&
    typeof (input.prototype as { catch?: unknown } | undefined)?.catch === 'function'
  );
}

export function compileGuards(
  rawGuards: readonly GuardInput[],
  compiled: CompiledContainer,
  plan: CompiledRoutePlan,
): CompiledGuardEntry[] {
  return rawGuards.map((g, idx): CompiledGuardEntry => {
    if (isGuardClass(g)) {
      const name = g.name || `guard#${String(idx)}`;
      const protoCanActivate = (g.prototype as { canActivate?: unknown } | undefined)?.canActivate;
      const isSingleton = compiled.effectiveScopeOf(g) === 'singleton';
      if (isSingleton && !compiled.isLazyOf(g)) {
        const inst = compiled.getSingleton<CanActivate>(g);
        const meta = extractGuardSecurityMeta([g, protoCanActivate, inst]);
        return {
          name,
          fn: (guardCtx) => inst.canActivate(guardCtx),
          singleton: inst,
          needsSlots: false,
          ...meta,
        };
      }
      const resolver = plan.getResolver<CanActivate>(g);
      const meta = extractGuardSecurityMeta([g, protoCanActivate]);
      return {
        name,
        fn: (guardCtx, slots, ctx) => resolver(slots, ctx).canActivate(guardCtx),
        resolver,
        needsSlots: !isSingleton,
        ...meta,
      };
    }
    if (typeof g === 'function') {
      const meta = extractGuardSecurityMeta([g]);
      return { name: g.name || `guard#${String(idx)}`, fn: g, needsSlots: false, ...meta };
    }
    const ctor: unknown = g.constructor;
    const instName = typeof ctor === 'function' ? ctor.name : '';
    const ctorSource =
      typeof ctor === 'function' && ctor !== Object && ctor !== Function ? ctor : undefined;
    const canActivateMethod: unknown = Reflect.get(g, 'canActivate');
    const meta = extractGuardSecurityMeta([ctorSource, canActivateMethod, g]);
    return {
      name: instName && instName !== 'Object' ? instName : `guard#${String(idx)}`,
      fn: (guardCtx) => g.canActivate(guardCtx),
      singleton: g,
      needsSlots: false,
      ...meta,
    };
  });
}

export function compileInterceptors(
  rawInterceptors: readonly InterceptorInput[],
  compiled: CompiledContainer,
  plan: CompiledRoutePlan,
): CompiledInterceptorEntry[] {
  return rawInterceptors.map((ic, idx): CompiledInterceptorEntry => {
    if (isInterceptorClass(ic)) {
      const name = ic.name || `interceptor#${String(idx)}`;
      const isSingleton = compiled.effectiveScopeOf(ic) === 'singleton';
      if (isSingleton && !compiled.isLazyOf(ic)) {
        const inst = compiled.getSingleton<Interceptor>(ic);
        return { name, fn: (ctx, next) => inst.intercept(ctx, next), singleton: inst, needsSlots: false };
      }
      const resolver = plan.getResolver<Interceptor>(ic);
      return {
        name,
        fn: (ctx, next, slots) => resolver(slots, ctx).intercept(ctx, next),
        needsSlots: !isSingleton,
      };
    }
    if (typeof ic === 'function') {
      return { name: ic.name || `interceptor#${String(idx)}`, fn: ic, needsSlots: false };
    }
    const instName = ic.constructor.name;
    return {
      name: instName && instName !== 'Object' ? instName : `interceptor#${String(idx)}`,
      fn: (ctx, next) => ic.intercept(ctx, next),
      singleton: ic,
      needsSlots: false,
    };
  });
}

const EMPTY_CATCH_TYPES: readonly ErrorConstructor[] = Object.freeze([]);

function resolveFilterCatchTypes(
  filter: ExceptionFilter,
  filterName: string,
): readonly ErrorConstructor[] {
  const rawCatches: unknown = filter.catches;
  if (rawCatches !== undefined) {
    if (!Array.isArray(rawCatches)) {
      throw new ClassError(
        `Exception filter "${filterName}" has an invalid "catches" property (expected an array of error constructors).`,
        'CLASS_INVALID_FILTER_CATCHES',
        {
          fix: 'Pass "catches: [YourError]" with error constructors, or "catches: []" for an explicit catch-all filter.',
        },
      );
    }
    const len = rawCatches.length;
    if (len === 0) return EMPTY_CATCH_TYPES;
    const validated: ErrorConstructor[] = [];
    for (let i = 0; i < len; i++) {
      const entry: unknown = rawCatches[i];
      if (typeof entry !== 'function') {
        throw new ClassError(
          `Exception filter "${filterName}" has a non-constructor entry in "catches" at index ${String(i)}.`,
          'CLASS_INVALID_FILTER_CATCHES',
          {
            fix: 'Ensure every entry in "catches" is an Error constructor function (e.g. [NotFoundError]).',
          },
        );
      }
      validated.push(entry as ErrorConstructor);
    }
    return Object.freeze(validated);
  }
  const ctor: unknown = filter.constructor;
  return typeof ctor === 'function' ? getCatchErrors(ctor) : EMPTY_CATCH_TYPES;
}

export function compileFilters(
  rawFilters: readonly FilterInput[],
  compiled: CompiledContainer,
  plan: CompiledRoutePlan,
): CompiledFilter[] {
  return rawFilters.map((f, idx): CompiledFilter => {
    if (isFilterClass(f)) {
      const name = f.name || `filter#${String(idx)}`;
      const catchTypes = getCatchErrors(f);
      const isSingleton = compiled.effectiveScopeOf(f) === 'singleton';
      if (isSingleton && !compiled.isLazyOf(f)) {
        const inst = compiled.getSingleton<ExceptionFilter>(f);
        return { name, catchTypes, invoke: (err, ctx) => inst.catch(err, ctx), needsSlots: false };
      }
      const resolver = plan.getResolver<ExceptionFilter>(f);
      return {
        name,
        catchTypes,
        invoke: (err, ctx, slots) => resolver(slots, ctx).catch(err, ctx),
        needsSlots: !isSingleton,
      };
    }
    const ctor: unknown = f.constructor;
    const instName = typeof ctor === 'function' ? ctor.name : '';
    const name = instName && instName !== 'Object' ? instName : `filter#${String(idx)}`;
    return {
      name,
      catchTypes: resolveFilterCatchTypes(f, name),
      invoke: (err, ctx) => f.catch(err, ctx),
      needsSlots: false,
    };
  });
}

function continueValidatorAsync1(
  pending: PromiseLike<ValidationOutcome>,
  ctx: RouteContext,
  slots: unknown[] | undefined,
  nextStage: PipelineFn,
): PromiseLike<unknown> {
  return pending.then((outcome) => {
    if (outcome === VALIDATION_ABORTED) return undefined;
    return nextStage(ctx, slots);
  });
}

function continueGuardAsync1(
  pending: PromiseLike<boolean>,
  ctx: RouteContext,
  slots: unknown[] | undefined,
  nextStage: PipelineFn,
  shortCircuitForbidden: boolean,
  denyStatus: GuardDenyStatus,
): PromiseLike<unknown> {
  return pending.then((ok) => {
    if ((ok as unknown) !== true) {
      return denyGuardResponse(ctx, denyStatus, shortCircuitForbidden);
    }
    return nextStage(ctx, slots);
  });
}

function finishGuardOutcome(
  allowed: unknown,
  ctx: RouteContext,
  slots: unknown[] | undefined,
  nextStage: PipelineFn,
  shortCircuitForbidden: boolean,
  denyStatus: GuardDenyStatus,
): unknown {
  if (allowed === false) {
    return denyGuardResponse(ctx, denyStatus, shortCircuitForbidden);
  }
  if (isThenable(allowed)) {
    return continueGuardAsync1(
      allowed as PromiseLike<boolean>,
      ctx,
      slots,
      nextStage,
      shortCircuitForbidden,
      denyStatus,
    );
  }
  if (allowed !== true) {
    return denyGuardResponse(ctx, denyStatus, shortCircuitForbidden);
  }
  return nextStage(ctx, slots);
}

export function composeInterceptors(
  compiledInterceptors: readonly CompiledInterceptorEntry[],
  runAction: PipelineFn,
  needsSlotArray: boolean,
): PipelineFn {
  const icLen = compiledInterceptors.length;
  if (icLen === 0) return runAction;

  if (icLen === 1) {
    const e0 = compiledInterceptors[0]!;
    if (e0.needsSlots) {
      const ic0 = e0.fn;
      return (ctx, slots) => ic0(ctx, () => runAction(ctx, slots), slots);
    }
    if (e0.singleton) {
      const inst0 = e0.singleton;
      return needsSlotArray
        ? (ctx, slots) => inst0.intercept(ctx, () => runAction(ctx, slots))
        : (ctx) => inst0.intercept(ctx, () => runAction(ctx));
    }
    const ic0 = e0.fn;
    return needsSlotArray
      ? (ctx, slots) => ic0(ctx, () => runAction(ctx, slots))
      : (ctx) => ic0(ctx, () => runAction(ctx));
  }

  if (icLen === 2) {
    const e0 = compiledInterceptors[0]!;
    const e1 = compiledInterceptors[1]!;
    if (!needsSlotArray && !e0.needsSlots && !e1.needsSlots) {
      const inst0 = e0.singleton;
      const inst1 = e1.singleton;
      if (inst0 && inst1) {
        return (ctx) => inst0.intercept(ctx, () => inst1.intercept(ctx, () => runAction(ctx)));
      }
      if (inst0) {
        const ic1 = e1.fn;
        return (ctx) => inst0.intercept(ctx, () => ic1(ctx, () => runAction(ctx)));
      }
      if (inst1) {
        const ic0 = e0.fn;
        return (ctx) => ic0(ctx, () => inst1.intercept(ctx, () => runAction(ctx)));
      }
      const ic0 = e0.fn;
      const ic1 = e1.fn;
      return (ctx) => ic0(ctx, () => ic1(ctx, () => runAction(ctx)));
    }
    const ic0 = e0.fn;
    const ic1 = e1.fn;
    return (ctx, slots) => ic0(ctx, () => ic1(ctx, () => runAction(ctx, slots), slots), slots);
  }

  const entries = compiledInterceptors.slice();
  return (ctx, slots) => {
    const stepAt = (index: number): unknown => {
      if (index >= icLen) {
        return needsSlotArray ? runAction(ctx, slots) : runAction(ctx);
      }
      const entry = entries[index]!;
      const next = (): unknown => stepAt(index + 1);
      if (entry.needsSlots) return entry.fn(ctx, next, slots);
      if (entry.singleton) return entry.singleton.intercept(ctx, next);
      return entry.fn(ctx, next);
    };
    return stepAt(0);
  };
}

export function composeValidators(
  compiledValidators: readonly CompiledValidatorFn[],
  nextStage: PipelineFn,
  needsSlotArray: boolean,
): PipelineFn {
  const valLen = compiledValidators.length;
  if (valLen === 0) return nextStage;

  if (valLen === 1) {
    const v0 = compiledValidators[0]!;
    return needsSlotArray
      ? (ctx, slots) => {
          const res = v0(ctx);
          if (res !== undefined) {
            if (res === VALIDATION_ABORTED) return undefined;
            if (isThenable(res)) return continueValidatorAsync1(res, ctx, slots, nextStage);
          }
          return nextStage(ctx, slots);
        }
      : (ctx) => {
          const res = v0(ctx);
          if (res !== undefined) {
            if (res === VALIDATION_ABORTED) return undefined;
            if (isThenable(res)) return continueValidatorAsync1(res, ctx, undefined, nextStage);
          }
          return nextStage(ctx);
        };
  }

  const continueValidatorsAsync = async (
    startIdx: number,
    pending: PromiseLike<ValidationOutcome>,
    ctx: RouteContext,
    slots?: unknown[],
  ): Promise<unknown> => {
    if ((await pending) === VALIDATION_ABORTED) return undefined;
    for (let i = startIdx + 1; i < valLen; i++) {
      if ((await compiledValidators[i]!(ctx)) === VALIDATION_ABORTED) return undefined;
    }
    return nextStage(ctx, slots);
  };

  return (ctx, slots) => {
    for (let i = 0; i < valLen; i++) {
      const res = compiledValidators[i]!(ctx);
      if (res !== undefined) {
        if (res === VALIDATION_ABORTED) return undefined;
        if (isThenable(res)) return continueValidatorsAsync(i, res, ctx, slots);
      }
    }
    return nextStage(ctx, slots);
  };
}

export function composeGuards(
  compiledGuards: readonly CompiledGuardEntry[],
  nextStage: PipelineFn,
  shortCircuitErrors: boolean,
  routeMetadata: ReadonlyMap<string | symbol, unknown> = EMPTY_METADATA_MAP,
): PipelineFn {
  const guardLen = compiledGuards.length;
  if (guardLen === 0) return nextStage;

  if (guardLen === 1) {
    const entry0 = compiledGuards[0]!;
    const denyStatus0 = entry0.denyStatus;
    if (!entry0.needsSlots) {
      if (entry0.singleton !== undefined) {
        const inst0 = entry0.singleton;
        return (ctx, slots) => {
          const allowed = inst0.canActivate(new LazyGuardContext(ctx, routeMetadata));
          if (allowed === true) return nextStage(ctx, slots);
          return finishGuardOutcome(allowed, ctx, slots, nextStage, shortCircuitErrors, denyStatus0);
        };
      }
      const g0 = entry0.fn;
      return (ctx, slots) => {
        const allowed = g0(new LazyGuardContext(ctx, routeMetadata));
        if (allowed === true) return nextStage(ctx, slots);
        return finishGuardOutcome(allowed, ctx, slots, nextStage, shortCircuitErrors, denyStatus0);
      };
    }

    if (entry0.resolver !== undefined) {
      const guardResolver = entry0.resolver;
      return (ctx, slots) => {
        const allowed = guardResolver(slots, ctx).canActivate(
          new LazyGuardContext(ctx, routeMetadata),
        );
        if (allowed === true) return nextStage(ctx, slots);
        return finishGuardOutcome(allowed, ctx, slots, nextStage, shortCircuitErrors, denyStatus0);
      };
    }
    const g0 = entry0.fn;
    return (ctx, slots) => {
      const allowed = g0(new LazyGuardContext(ctx, routeMetadata), slots, ctx);
      if (allowed === true) return nextStage(ctx, slots);
      return finishGuardOutcome(allowed, ctx, slots, nextStage, shortCircuitErrors, denyStatus0);
    };
  }

  const continueGuardsAsync = async (
    startIdx: number,
    pending: PromiseLike<boolean>,
    guardCtx: GuardContext,
    ctx: RouteContext,
    slots?: unknown[],
  ): Promise<unknown> => {
    if (((await pending) as unknown) !== true) {
      return denyGuardResponse(ctx, compiledGuards[startIdx]!.denyStatus, shortCircuitErrors);
    }
    for (let i = startIdx + 1; i < guardLen; i++) {
      if (((await compiledGuards[i]!.fn(guardCtx, slots, ctx)) as unknown) !== true) {
        return denyGuardResponse(ctx, compiledGuards[i]!.denyStatus, shortCircuitErrors);
      }
    }
    return nextStage(ctx, slots);
  };

  return (ctx, slots) => {
    const guardCtx = new LazyGuardContext(ctx, routeMetadata);
    for (let i = 0; i < guardLen; i++) {
      const entry = compiledGuards[i]!;
      const allowed: unknown = entry.fn(guardCtx, slots, ctx);
      if (allowed === true) continue;
      if (allowed === false) {
        return denyGuardResponse(ctx, entry.denyStatus, shortCircuitErrors);
      }
      if (isThenable(allowed)) {
        return continueGuardsAsync(i, allowed as PromiseLike<boolean>, guardCtx, ctx, slots);
      }
      return denyGuardResponse(ctx, entry.denyStatus, shortCircuitErrors);
    }
    return nextStage(ctx, slots);
  };
}

export function composeMiddlewares(
  compiledMiddlewares: readonly MiddlewareFn[],
  nextStage: PipelineFn,
  needsSlotArray: boolean,
): PipelineFn {
  const mwLen = compiledMiddlewares.length;
  if (mwLen === 0) return nextStage;
  let current: PipelineFn = nextStage;
  for (let i = mwLen - 1; i >= 0; i--) {
    const mw = compiledMiddlewares[i]!;
    const downstream = current;
    current = needsSlotArray
      ? (ctx, slots) => mw(ctx, () => downstream(ctx, slots))
      : (ctx) => mw(ctx, () => downstream(ctx));
  }
  return current;
}

export function collectMatchingFilters(
  filters: readonly CompiledFilter[],
  error: unknown,
): CompiledFilter[] {
  const matched: CompiledFilter[] = [];
  for (const filter of filters) {
    if (filter.catchTypes.length === 0) continue;
    for (const catchType of filter.catchTypes) {
      if (error instanceof catchType) {
        matched.push(filter);
        break;
      }
    }
  }
  for (const filter of filters) {
    if (filter.catchTypes.length === 0) {
      matched.push(filter);
    }
  }
  return matched;
}

export function handleBuiltInOrRethrow(error: unknown, ctx: RouteContext): unknown {
  if (error instanceof GuardUnauthorizedError) {
    return error.message === 'Unauthorized'
      ? ctx.json(DEFAULT_UNAUTHORIZED_BODY, 401)
      : ctx.json(toErrorEnvelope(new GuardUnauthorizedError(error.message)), 401);
  }
  if (error instanceof GuardForbiddenError) {
    return error.message === 'Forbidden'
      ? ctx.json(DEFAULT_FORBIDDEN_BODY, 403)
      : ctx.json(toErrorEnvelope(new GuardForbiddenError(error.message)), 403);
  }
  if (error instanceof GuardNotFoundError) {
    return error.message === 'Not Found'
      ? ctx.json(DEFAULT_NOT_FOUND_BODY, 404)
      : ctx.json(toErrorEnvelope(new GuardNotFoundError(error.message)), 404);
  }
  if (error instanceof ValidationError) {
    return ctx.json(
      toErrorEnvelope(error),
      error.status,
    );
  }
  throw error;
}

async function runFiltersAsync(
  matched: readonly CompiledFilter[],
  startIndex: number,
  pending: PromiseLike<unknown>,
  error: unknown,
  ctx: RouteContext,
  slots: unknown[] | undefined,
): Promise<unknown> {
  const firstVal = await pending;
  if (firstVal !== undefined || ctx.responded) {
    return settlePlain(ctx, firstVal);
  }
  for (let i = startIndex + 1; i < matched.length; i++) {
    const res = matched[i]!.invoke(error, ctx, slots);
    const val = isThenable(res) ? await res : res;
    if (val !== undefined || (ctx as { responded: boolean }).responded) {
      return settlePlain(ctx, val);
    }
  }
  return handleBuiltInOrRethrow(error, ctx);
}

export function buildErrorHandler(compiledFilters: readonly CompiledFilter[]): ErrorHandlerFn {
  const hasFilters = compiledFilters.length > 0;
  return (error, ctx, slots) => {
    if (hasFilters) {
      const matched = collectMatchingFilters(compiledFilters, error);
      for (let i = 0; i < matched.length; i++) {
        const filtered = matched[i]!.invoke(error, ctx, slots);
        if (isThenable(filtered)) {
          return runFiltersAsync(matched, i, filtered, error, ctx, slots);
        }
        if (filtered !== undefined || ctx.responded) {
          return settlePlain(ctx, filtered);
        }
      }
    }
    return handleBuiltInOrRethrow(error, ctx);
  };
}
