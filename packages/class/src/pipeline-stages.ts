import { ForbiddenError } from '@nextrush/errors';
import type {
  CompiledContainer,
  CompiledRoutePlan,
  Constructor,
  RouteScopedResolver,
} from '@nextrush/di';
import { getCatchErrors } from './decorators.js';
import { EMPTY_METADATA_MAP, LazyGuardContext } from './guard-context.js';
import type { PipelineFn } from './param-invoker.js';
import {
  isPromiseLike,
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

export const DEFAULT_FORBIDDEN_BODY = Object.freeze({ error: 'Forbidden' });

export class GuardForbiddenError extends ForbiddenError {
  constructor(message = 'Forbidden') {
    super(message);
    this.name = 'GuardForbiddenError';
  }
}

export type CompiledGuard = (
  guardCtx: GuardContext,
  slots?: unknown[],
  ctx?: RouteContext,
) => boolean | Promise<boolean>;

export type CompiledInterceptor = (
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
      if (compiled.effectiveScopeOf(g) === 'singleton') {
        const inst = compiled.getSingleton<CanActivate>(g);
        return { name, fn: (guardCtx) => inst.canActivate(guardCtx), singleton: inst, needsSlots: false };
      }
      const resolver = plan.getResolver<CanActivate>(g);
      return {
        name,
        fn: (guardCtx, slots, ctx) => resolver(slots, ctx).canActivate(guardCtx),
        resolver,
        needsSlots: true,
      };
    }
    if (typeof g === 'function') {
      return { name: g.name || `guard#${String(idx)}`, fn: g, needsSlots: false };
    }
    const instName = g.constructor?.name;
    return {
      name: instName && instName !== 'Object' ? instName : `guard#${String(idx)}`,
      fn: (guardCtx) => g.canActivate(guardCtx),
      singleton: g,
      needsSlots: false,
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
      if (compiled.effectiveScopeOf(ic) === 'singleton') {
        const inst = compiled.getSingleton<Interceptor>(ic);
        return { name, fn: (ctx, next) => inst.intercept(ctx, next), singleton: inst, needsSlots: false };
      }
      const resolver = plan.getResolver<Interceptor>(ic);
      return {
        name,
        fn: (ctx, next, slots) => resolver(slots, ctx).intercept(ctx, next),
        needsSlots: true,
      };
    }
    if (typeof ic === 'function') {
      return { name: ic.name || `interceptor#${String(idx)}`, fn: ic, needsSlots: false };
    }
    const instName = ic.constructor?.name;
    return {
      name: instName && instName !== 'Object' ? instName : `interceptor#${String(idx)}`,
      fn: (ctx, next) => ic.intercept(ctx, next),
      singleton: ic,
      needsSlots: false,
    };
  });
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
      if (compiled.effectiveScopeOf(f) === 'singleton') {
        const inst = compiled.getSingleton<ExceptionFilter>(f);
        return { name, catchTypes, invoke: (err, ctx) => inst.catch(err, ctx), needsSlots: false };
      }
      const resolver = plan.getResolver<ExceptionFilter>(f);
      return {
        name,
        catchTypes,
        invoke: (err, ctx, slots) => resolver(slots, ctx).catch(err, ctx),
        needsSlots: true,
      };
    }
    const instName = f.constructor?.name;
    return {
      name: instName && instName !== 'Object' ? instName : `filter#${String(idx)}`,
      catchTypes: getCatchErrors(f.constructor),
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
): PromiseLike<unknown> {
  return pending.then((ok) => {
    if (!ok) {
      if (shortCircuitForbidden) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
      throw new GuardForbiddenError();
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
): unknown {
  if (allowed === false) {
    if (shortCircuitForbidden) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
    throw new GuardForbiddenError();
  }
  if (isPromiseLike(allowed)) {
    return continueGuardAsync1(
      allowed as PromiseLike<boolean>,
      ctx,
      slots,
      nextStage,
      shortCircuitForbidden,
    );
  }
  if (!allowed) {
    if (shortCircuitForbidden) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
    throw new GuardForbiddenError();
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

  let current: PipelineFn = runAction;
  for (let i = icLen - 1; i >= 0; i--) {
    const entry = compiledInterceptors[i]!;
    const nextStage = current;
    if (entry.needsSlots) {
      const fn = entry.fn;
      current = (ctx, slots) => fn(ctx, () => nextStage(ctx, slots), slots);
    } else if (entry.singleton) {
      const inst = entry.singleton;
      current = needsSlotArray
        ? (ctx, slots) => inst.intercept(ctx, () => nextStage(ctx, slots))
        : (ctx) => inst.intercept(ctx, () => nextStage(ctx));
    } else {
      const fn = entry.fn;
      current = needsSlotArray
        ? (ctx, slots) => fn(ctx, () => nextStage(ctx, slots))
        : (ctx) => fn(ctx, () => nextStage(ctx));
    }
  }
  return current;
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
            if (isPromiseLike(res)) return continueValidatorAsync1(res, ctx, slots, nextStage);
          }
          return nextStage(ctx, slots);
        }
      : (ctx) => {
          const res = v0(ctx);
          if (res !== undefined) {
            if (res === VALIDATION_ABORTED) return undefined;
            if (isPromiseLike(res)) return continueValidatorAsync1(res, ctx, undefined, nextStage);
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
        if (isPromiseLike(res)) return continueValidatorsAsync(i, res, ctx, slots);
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
    if (!entry0.needsSlots) {
      if (entry0.singleton !== undefined) {
        const inst0 = entry0.singleton;
        return (ctx, slots) => {
          const allowed = inst0.canActivate(new LazyGuardContext(ctx, routeMetadata));
          if (allowed === true) return nextStage(ctx, slots);
          return finishGuardOutcome(allowed, ctx, slots, nextStage, shortCircuitErrors);
        };
      }
      const g0 = entry0.fn;
      return (ctx, slots) => {
        const allowed = g0(new LazyGuardContext(ctx, routeMetadata));
        if (allowed === true) return nextStage(ctx, slots);
        return finishGuardOutcome(allowed, ctx, slots, nextStage, shortCircuitErrors);
      };
    }

    if (entry0.resolver !== undefined) {
      const guardResolver = entry0.resolver;
      return (ctx, slots) => {
        const allowed = guardResolver(slots, ctx).canActivate(
          new LazyGuardContext(ctx, routeMetadata),
        );
        if (allowed === true) return nextStage(ctx, slots);
        return finishGuardOutcome(allowed, ctx, slots, nextStage, shortCircuitErrors);
      };
    }
    const g0 = entry0.fn;
    return (ctx, slots) => {
      const allowed = g0(new LazyGuardContext(ctx, routeMetadata), slots, ctx);
      if (allowed === true) return nextStage(ctx, slots);
      return finishGuardOutcome(allowed, ctx, slots, nextStage, shortCircuitErrors);
    };
  }

  const continueGuardsAsync = async (
    startIdx: number,
    pending: PromiseLike<boolean>,
    guardCtx: GuardContext,
    ctx: RouteContext,
    slots?: unknown[],
  ): Promise<unknown> => {
    if (!(await pending)) {
      if (shortCircuitErrors) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
      throw new GuardForbiddenError();
    }
    for (let i = startIdx + 1; i < guardLen; i++) {
      if (!(await compiledGuards[i]!.fn(guardCtx, slots, ctx))) {
        if (shortCircuitErrors) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
        throw new GuardForbiddenError();
      }
    }
    return nextStage(ctx, slots);
  };

  return (ctx, slots) => {
    const guardCtx = new LazyGuardContext(ctx, routeMetadata);
    for (let i = 0; i < guardLen; i++) {
      const allowed: unknown = compiledGuards[i]!.fn(guardCtx, slots, ctx);
      if (allowed === true) continue;
      if (allowed === false) {
        if (shortCircuitErrors) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
        throw new GuardForbiddenError();
      }
      if (isPromiseLike(allowed)) {
        return continueGuardsAsync(i, allowed as PromiseLike<boolean>, guardCtx, ctx, slots);
      }
      if (!allowed) {
        if (shortCircuitErrors) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
        throw new GuardForbiddenError();
      }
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
  if (mwLen === 1) {
    const m0 = compiledMiddlewares[0]!;
    return needsSlotArray
      ? (ctx, slots) => m0(ctx, () => nextStage(ctx, slots))
      : (ctx) => m0(ctx, () => nextStage(ctx));
  }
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

function collectMatchingFilters(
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

function handleBuiltInOrRethrow(error: unknown, ctx: RouteContext): unknown {
  if (error instanceof GuardForbiddenError) {
    return error.message === 'Forbidden'
      ? ctx.json(DEFAULT_FORBIDDEN_BODY, 403)
      : ctx.json({ error: error.message }, 403);
  }
  if (error instanceof ValidationError) {
    return ctx.json(
      {
        error: error.message,
        code: error.code,
        target: error.target,
        issues: error.issues,
      },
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
    const val = isPromiseLike(res) ? await res : res;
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
        if (isPromiseLike(filtered)) {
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
