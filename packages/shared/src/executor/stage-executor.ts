import {
  DISPATCH_SETTLED_SYNC,
  MIDDLEWARE_NAME_KEY,
  ROUTE_CAPS_ALL_MASK,
  SECURITY_CAPABILITIES,
  SKIP_ON_BODYLESS,
  STAGE_EFFECTS,
  STAGE_EFFECTS_ALL_MASK,
  STAGE_KIND,
  STAGE_SECURITY_CAPABILITIES,
  StageEffects,
  StageKind,
  type Context,
  type DispatchMarkerCarrier,
  type ExecutionTier,
  type Middleware,
  type RouteAuthPolicy,
  type RouteCapsMask,
  type RouteHandler,
  type SecurityCapability,
  type SecurityProfile,
  type StageEffectsMask,
  type StageIR,
  type StageKindValue,
} from '@nextrush/types';
import { WRAPPED_STAGE_ORIGINS_KEY } from '@nextrush/types/symbols';
import { isBodylessMethod } from '../http.js';
import { isThenable } from '../thenable.js';
import { settleHandlerReturn, RESOLVED_PROMISE } from '../settle.js';
import { resolveMountPathEquivalence } from '../text.js';
import { composePipeline } from './middleware';
import { rejectMultipleNext, rejectSyncError } from './middleware-fastpaths';

const NOOP_NEXT = (): Promise<void> => RESOLVED_PROMISE;

export function isValidStageEffectsMask(value: unknown): value is StageEffectsMask {
  return typeof value === 'number' && (value & STAGE_EFFECTS_ALL_MASK) === value;
}

export function isValidRouteCapsMask(value: unknown): value is RouteCapsMask {
  return typeof value === 'number' && (value & ROUTE_CAPS_ALL_MASK) === value;
}

export function isValidStageKind(value: unknown): value is StageKindValue {
  return typeof value === 'number' && (value & 0x07) === value;
}

export function isValidExecutionTier(value: unknown): value is ExecutionTier {
  return (
    typeof value === 'string' &&
    (value === 'route-first-lean' || value === 'tier1-direct' || value === 'tier1-onion')
  );
}

export function tagStage<T extends Middleware>(fn: T, kind: StageKindValue): T {
  if (!isValidStageKind(kind)) {
    // ax-allow: web-spec
    throw new RangeError(
      `Invalid StageKind ${String(kind)}; expected an integer in [0, 7] (StageKind.ONION..StageKind.FILTER).`
    );
  }
  (fn as unknown as Record<symbol, StageKindValue>)[STAGE_KIND] = (kind | 0) as StageKindValue;
  return fn;
}

export function tagStageEffects<T extends Middleware>(fn: T, effects: StageEffectsMask): T {
  if (!isValidStageEffectsMask(effects)) {
    // ax-allow: web-spec
    throw new RangeError(
      `Invalid StageEffects mask ${String(effects)}; expected a non-negative integer bitmask within 0x${STAGE_EFFECTS_ALL_MASK.toString(16)}.`
    );
  }
  const slot = fn as unknown as Record<symbol, unknown>;
  const stored = slot[STAGE_EFFECTS];
  const base = isValidStageEffectsMask(stored) ? stored : 0;
  slot[STAGE_EFFECTS] = base | effects;
  return fn;
}

export function classifyStageEffects(fn: Middleware): StageEffectsMask {
  const tagged = (fn as unknown as Record<symbol, unknown>)[STAGE_EFFECTS];
  if (!isValidStageEffectsMask(tagged)) return StageEffects.NONE;
  return tagged;
}

const VALID_SECURITY_CAPABILITIES: ReadonlySet<string> = new Set<string>(SECURITY_CAPABILITIES);

export function isSecurityCapability(value: unknown): value is SecurityCapability {
  return typeof value === 'string' && VALID_SECURITY_CAPABILITIES.has(value);
}

function addEffectDerivedCapabilities(effects: StageEffectsMask, target: Set<SecurityCapability>): void {
  if ((effects & StageEffects.ENFORCES_AUTHN) !== 0) target.add('authn');
  if ((effects & StageEffects.ENFORCES_AUTHZ) !== 0) target.add('authz');
  if ((effects & StageEffects.RATE_LIMITS) !== 0) target.add('rate-limit');
}

function readStoredSecurityCapabilities(fn: Middleware): readonly SecurityCapability[] {
  const stored = (fn as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES];
  if (!Array.isArray(stored)) return [];
  const valid: SecurityCapability[] = [];
  for (const item of stored) {
    if (isSecurityCapability(item)) valid.push(item);
  }
  return valid;
}

export function tagSecurityCapabilities<T extends Middleware>(
  fn: T,
  capabilities: readonly SecurityCapability[],
): T {
  const merged = new Set<SecurityCapability>(readStoredSecurityCapabilities(fn));
  for (const cap of capabilities) {
    if (!isSecurityCapability(cap)) {
      // ax-allow: web-spec
      throw new RangeError(
        `Invalid SecurityCapability "${String(cap)}"; expected one of: ${SECURITY_CAPABILITIES.join(', ')}.`,
      );
    }
    merged.add(cap);
  }
  if (merged.size > 0) {
    (fn as unknown as Record<symbol, readonly SecurityCapability[]>)[STAGE_SECURITY_CAPABILITIES] =
      Object.freeze(Array.from(merged).sort());
  }
  return fn;
}

export function classifySecurityCapabilities(fn: Middleware): readonly SecurityCapability[] {
  const merged = new Set<SecurityCapability>(readStoredSecurityCapabilities(fn));
  addEffectDerivedCapabilities(classifyStageEffects(fn), merged);
  if (merged.size === 0) return [];
  return Array.from(merged).sort();
}

export interface RouteSecurityPolicyInput {
  readonly policy: RouteAuthPolicy | undefined;
  readonly capabilities: ReadonlySet<SecurityCapability>;
  readonly isMutation: boolean;
  readonly profile?: SecurityProfile;
}

export type RouteSecurityPolicyViolation =
  | 'missing-authn'
  | 'missing-authz'
  | 'missing-webhook-hmac';

export interface RouteSecurityPolicyVerdict {
  readonly ok: boolean;
  readonly violations: readonly RouteSecurityPolicyViolation[];
}

export function verifyRouteSecurityPolicy(
  input: RouteSecurityPolicyInput,
): RouteSecurityPolicyVerdict {
  const { policy, capabilities, isMutation, profile } = input;
  const hasAuthN = capabilities.has('authn');
  const hasAuthZ = capabilities.has('authz');
  const violations: RouteSecurityPolicyViolation[] = [];

  if (policy === 'webhook-hmac') {
    if (!capabilities.has('webhook-hmac')) {
      violations.push('missing-webhook-hmac');
    }
    return { ok: violations.length === 0, violations };
  }

  if (policy === 'authenticated') {
    if (!hasAuthN) {
      violations.push('missing-authn');
    } else if (
      isMutation &&
      !hasAuthZ &&
      (profile === 'strict-api' || profile === 'internal-service')
    ) {
      violations.push('missing-authz');
    }
    return { ok: violations.length === 0, violations };
  }

  if (policy === 'authorized') {
    if (!hasAuthN) violations.push('missing-authn');
    if (!hasAuthZ) violations.push('missing-authz');
    return { ok: violations.length === 0, violations };
  }

  if (policy === 'public') {
    return { ok: true, violations };
  }

  if (isMutation) {
    if (!hasAuthN) {
      violations.push('missing-authn');
    } else if (
      !hasAuthZ &&
      (profile === 'strict-api' || profile === 'internal-service')
    ) {
      violations.push('missing-authz');
    }
  }

  return { ok: violations.length === 0, violations };
}

export function classifyStageKind(fn: Middleware): StageKindValue {
  const tagged = (fn as unknown as Record<symbol, unknown>)[STAGE_KIND];
  if (isValidStageKind(tagged)) {
    return tagged;
  }
  return StageKind.ONION;
}

export function toStageIR(fn: Middleware, index = 0): StageIR {
  const stage: StageIR = { kind: classifyStageKind(fn), name: middlewareName(fn, index), fn };
  const skipOnBodyless = (fn as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS] === true;
  const effects = classifyStageEffects(fn);
  const securityCapabilities = classifySecurityCapabilities(fn);
  const hasEffects = effects !== StageEffects.NONE;
  const hasCaps = securityCapabilities.length > 0;
  if (!skipOnBodyless && !hasEffects && !hasCaps) return stage;
  return {
    ...stage,
    ...(skipOnBodyless ? { skipOnBodyless: true } : {}),
    ...(hasEffects ? { effects } : {}),
    ...(hasCaps ? { securityCapabilities } : {}),
  };
}

export function isStageEffectiveForMethod(
  stage: Pick<StageIR, 'skipOnBodyless'>,
  method: string,
): boolean {
  return !(stage.skipOnBodyless === true && isBodylessMethod(method.toUpperCase()));
}

export function filterEffectiveStages(
  stages: readonly StageIR[],
  method: string,
): readonly StageIR[] {
  if (!isBodylessMethod(method.toUpperCase())) return stages;
  let hasSkipped = false;
  for (const stage of stages) {
    if (stage.skipOnBodyless === true) {
      hasSkipped = true;
      break;
    }
  }
  if (!hasSkipped) return stages;
  return stages.filter((s) => s.skipOnBodyless !== true);
}

export function markSkipOnBodyless<T extends Middleware>(fn: T): T {
  (fn as unknown as Record<symbol, boolean>)[SKIP_ON_BODYLESS] = true;
  return fn;
}

export function recordWrappedStageOrigins<T extends Middleware>(
  wrapped: T,
  origins: readonly Middleware[],
  effects?: StageEffectsMask,
  capabilities?: readonly SecurityCapability[],
): T {
  const slot = wrapped as unknown as Record<symbol, unknown>;
  const existing = slot[WRAPPED_STAGE_ORIGINS_KEY];
  const merged: unknown[] = Array.isArray(existing) ? [...(existing as unknown[]), ...origins] : [...origins];
  slot[WRAPPED_STAGE_ORIGINS_KEY] = merged;
  if (effects !== undefined && effects !== StageEffects.NONE) {
    tagStageEffects(wrapped, effects);
  }
  const inheritedCaps = new Set<SecurityCapability>();
  if (capabilities !== undefined) {
    for (const cap of capabilities) inheritedCaps.add(cap);
  }
  for (const origin of origins) {
    if (typeof origin !== 'function') continue;
    for (const cap of classifySecurityCapabilities(origin)) inheritedCaps.add(cap);
  }
  if (inheritedCaps.size > 0) {
    tagSecurityCapabilities(wrapped, Array.from(inheritedCaps));
  }
  return wrapped;
}

export function stageWrapsOrigin(
  stageFn: unknown,
  target: unknown,
  visited = new Set<unknown>(),
): boolean {
  if (stageFn === target) return true;
  if (typeof stageFn !== 'function' || visited.has(stageFn)) return false;
  visited.add(stageFn);
  const origins = (stageFn as unknown as Record<symbol, unknown>)[WRAPPED_STAGE_ORIGINS_KEY];
  if (!Array.isArray(origins)) return false;
  for (const origin of origins) {
    if (stageWrapsOrigin(origin, target, visited)) return true;
  }
  return false;
}

function middlewareName(fn: Middleware, index: number): string {
  const customName = (fn as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY];
  if (typeof customName === 'string' && customName.length > 0) return customName;
  if (typeof fn.name === 'string' && fn.name.length > 0) return fn.name;
  return `middleware#${String(index)}`;
}

function markSync(ctx: Context): Promise<void> {
  (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  return RESOLVED_PROMISE;
}

function sealNextSlot(ctx: Context): void {
  if (ctx.setNext) ctx.setNext(rejectMultipleNext);
}

function invokeHandlerStage(ctx: Context, handler: RouteHandler, shouldMarkSync: boolean): Promise<void> {
  if (ctx.setNext) ctx.setNext(NOOP_NEXT);
  try {
    const result = handler(ctx, NOOP_NEXT) as unknown;
    if (result === undefined || result === RESOLVED_PROMISE) {
      if (ctx.setNext) ctx.setNext(rejectMultipleNext);
      return shouldMarkSync ? markSync(ctx) : RESOLVED_PROMISE;
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (val) => {
          sealNextSlot(ctx);
          return settleHandlerReturn(ctx, val);
        },
        (err: unknown) => {
          sealNextSlot(ctx);
          throw err;
        }
      );
    }
    const settled = settleHandlerReturn(ctx, result);
    if (settled !== undefined) {
      return settled.then(
        () => {
          sealNextSlot(ctx);
        },
        (err: unknown) => {
          sealNextSlot(ctx);
          throw err;
        }
      );
    }
    if (ctx.setNext) ctx.setNext(rejectMultipleNext);
    return shouldMarkSync ? markSync(ctx) : RESOLVED_PROMISE;
  } catch (err: unknown) {
    if (ctx.setNext) ctx.setNext(rejectMultipleNext);
    return rejectSyncError(err);
  }
}

function runDirectStagesFrom(
  stages: readonly StageIR[],
  startIdx: number,
  ctx: Context,
  markSyncOnDone: boolean
): Promise<void> {
  const len = stages.length;
  for (let i = startIdx; i < len; i++) {
    const stage = stages[i]!;
    if (ctx.responded && stage.kind !== StageKind.AFTER) {
      continue;
    }
    if (stage.kind === StageKind.HANDLER) {
      if (i === len - 1) {
        return invokeHandlerStage(ctx, stage.fn, markSyncOnDone);
      }
      const res = invokeHandlerStage(ctx, stage.fn, false);
      if (res !== RESOLVED_PROMISE) {
        return res.then(() => runDirectStagesFrom(stages, i + 1, ctx, false));
      }
      continue;
    }
    if (ctx.setNext) ctx.setNext(NOOP_NEXT);
    let out: unknown;
    try {
      out = stage.fn(ctx, NOOP_NEXT);
    } catch (err: unknown) {
      sealNextSlot(ctx);
      return rejectSyncError(err);
    }
    sealNextSlot(ctx);
    if (out !== undefined && out !== RESOLVED_PROMISE) {
      let thenable: boolean;
      try {
        thenable = isThenable(out);
      } catch (err: unknown) {
        return rejectSyncError(err);
      }
      if (thenable) {
        return Promise.resolve(out).then(() => runDirectStagesFrom(stages, i + 1, ctx, false));
      }
    }
  }
  return markSyncOnDone ? markSync(ctx) : RESOLVED_PROMISE;
}

export function wrapMountedExecutor(
  exec: (ctx: Context) => Promise<void>,
  mountPrefix: string,
  resolveMountPath?: (path: string) => string | undefined,
  caseSensitive = false
): (ctx: Context) => Promise<void> {
  return function mountedStageExecutor(ctx: Context): Promise<void> {
    const outerPath = ctx.path;
    const stripped =
      resolveMountPath !== undefined
        ? resolveMountPath(outerPath)
        : resolveMountPathEquivalence(outerPath, mountPrefix, caseSensitive);
    if (stripped === undefined) {
      return exec(ctx);
    }
    (ctx as { path: string }).path = stripped;
    let pending: Promise<void>;
    try {
      pending = exec(ctx);
    } catch (err: unknown) {
      (ctx as { path: string }).path = outerPath;
      throw err;
    }
    if (pending === RESOLVED_PROMISE) {
      (ctx as { path: string }).path = outerPath;
      return RESOLVED_PROMISE;
    }
    return pending.then(
      () => {
        (ctx as { path: string }).path = outerPath;
      },
      (err: unknown) => {
        (ctx as { path: string }).path = outerPath;
        throw err;
      }
    );
  };
}

export interface CompileStageOptions {
  readonly warnDoubleResponse: boolean;
  readonly isBodyless?: boolean;
  readonly mountPrefix?: string;
  readonly resolveMountPath?: (path: string) => string | undefined;
  readonly mountCaseSensitive?: boolean;
}

function finishNonOnionStage(
  ctx: Context,
  kind: StageKindValue,
  hasDownstreamAfter: boolean,
  next: () => Promise<void>
): Promise<void> {
  return ctx.responded && kind !== StageKind.AFTER && !hasDownstreamAfter
    ? RESOLVED_PROMISE
    : next();
}

export function stageToMiddleware(stage: StageIR, hasDownstreamAfter = false): Middleware {
  if (stage.kind === StageKind.ONION) {
    return stage.fn;
  }
  const fn = stage.fn;
  const kind = stage.kind;
  return (ctx: Context, next: () => Promise<void>): Promise<void> => {
    if (kind !== StageKind.AFTER && ctx.responded) {
      return hasDownstreamAfter ? next() : RESOLVED_PROMISE;
    }
    if (ctx.setNext) ctx.setNext(NOOP_NEXT);
    let res: unknown;
    try {
      res = fn(ctx, NOOP_NEXT);
    } catch (err) {
      sealNextSlot(ctx);
      return rejectSyncError(err);
    }
    sealNextSlot(ctx);
    if (res === undefined || res === RESOLVED_PROMISE) {
      return finishNonOnionStage(ctx, kind, hasDownstreamAfter, next);
    }
    let thenable: boolean;
    try {
      thenable = isThenable(res);
    } catch (err: unknown) {
      return rejectSyncError(err);
    }
    if (thenable) {
      return Promise.resolve(res).then(() =>
        finishNonOnionStage(ctx, kind, hasDownstreamAfter, next)
      );
    }
    return finishNonOnionStage(ctx, kind, hasDownstreamAfter, next);
  };
}

export function appendStagesWithAfter(
  target: Middleware[],
  stages: readonly StageIR[],
  hasTrailingAfter = false
): boolean {
  let lastAfterIdx = -1;
  for (let i = stages.length - 1; i >= 0; i--) {
    if (stages[i]!.kind === StageKind.AFTER) {
      lastAfterIdx = i;
      break;
    }
  }
  if (!hasTrailingAfter && lastAfterIdx === -1) {
    for (const stage of stages) {
      target.push(stageToMiddleware(stage));
    }
    return false;
  }
  for (let i = 0; i < stages.length; i++) {
    target.push(stageToMiddleware(stages[i]!, hasTrailingAfter || i < lastAfterIdx));
  }
  return true;
}

export function compileSlotWithPrefix(
  preStages: readonly StageIR[],
  slotExec: (ctx: Context) => Promise<void>,
  warnDoubleResponse: boolean
): (ctx: Context) => Promise<void> {
  if (preStages.length === 0) return slotExec;
  const fns: Middleware[] = [];
  const hasAfter = appendStagesWithAfter(fns, preStages, false);
  fns.push(
    hasAfter
      ? (ctx: Context): Promise<void> => (ctx.responded ? RESOLVED_PROMISE : slotExec(ctx))
      : slotExec
  );
  return composePipeline(fns, warnDoubleResponse, true);
}

export function compileStageExecutor(
  stages: readonly StageIR[],
  options: CompileStageOptions
): (ctx: Context) => Promise<void> {
  if (
    stages.length === 1 &&
    stages[0]!.kind === StageKind.HANDLER &&
    !(options.isBodyless === true && stages[0]!.skipOnBodyless === true)
  ) {
    const handler = stages[0]!.fn;
    const exec = function runSingleHandlerStage(ctx: Context): Promise<void> {
      return invokeHandlerStage(ctx, handler, true);
    };
    const mountPrefix = options.mountPrefix;
    return mountPrefix !== undefined && mountPrefix !== '/'
      ? wrapMountedExecutor(exec, mountPrefix, options.resolveMountPath, options.mountCaseSensitive)
      : exec;
  }

  const active: readonly StageIR[] =
    options.isBodyless === true
      ? stages.filter((s) => s.skipOnBodyless !== true)
      : stages;

  const len = active.length;
  let exec: (ctx: Context) => Promise<void>;
  if (len === 0) {
    exec = markSync;
  } else if (len === 1 && active[0]!.kind === StageKind.HANDLER) {
    const handler = active[0]!.fn;
    exec = function runSingleHandlerStage(ctx: Context): Promise<void> {
      return invokeHandlerStage(ctx, handler, true);
    };
  } else {
    let hasOnion = false;
    for (let i = 0; i < len; i++) {
      if (active[i]!.kind === StageKind.ONION) {
        hasOnion = true;
        break;
      }
    }

    if (!hasOnion) {
      exec = (ctx: Context): Promise<void> => runDirectStagesFrom(active, 0, ctx, true);
    } else {
      const fns: Middleware[] = new Array<Middleware>(len);
      let hasAfter = false;
      for (let i = len - 1; i >= 0; i--) {
        const stage = active[i]!;
        if (stage.kind === StageKind.HANDLER) {
          const handler = stage.fn;
          const afterFlag = hasAfter;
          fns[i] = afterFlag
            ? (ctx: Context, next: () => Promise<void>): Promise<void> => {
                if (ctx.responded) return next();
                const res = invokeHandlerStage(ctx, handler, false);
                return res === RESOLVED_PROMISE ? next() : res.then(() => next());
              }
            : (ctx: Context): Promise<void> =>
                ctx.responded ? RESOLVED_PROMISE : invokeHandlerStage(ctx, handler, false);
        } else {
          fns[i] = stageToMiddleware(stage, hasAfter);
        }
        if (stage.kind === StageKind.AFTER) hasAfter = true;
      }

      const terminalLast = active[len - 1]!.kind === StageKind.HANDLER;
      exec = composePipeline(fns, options.warnDoubleResponse, terminalLast);
    }
  }

  const mountPrefix = options.mountPrefix;
  return mountPrefix !== undefined && mountPrefix !== '/'
    ? wrapMountedExecutor(exec, mountPrefix, options.resolveMountPath, options.mountCaseSensitive)
    : exec;
}

export function resetRouteMiss404(ctx: Context): void {
  if (ctx.status === 404 && (ctx as { _routeMiss404?: boolean })._routeMiss404 === true) {
    ctx.status = 200;
    (ctx as { _routeMiss404?: boolean })._routeMiss404 = false;
  }
}
