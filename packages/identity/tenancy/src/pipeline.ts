import { isNextRushError } from '@nextrush/errors';
import { hasDotSegment } from '@nextrush/http-codec/text';
import { isThenable } from '@nextrush/http-codec/thenable';
import {
  GUARD_DENY_STATUS_KEY,
  MIDDLEWARE_NAME_KEY,
  StageEffects,
  StageKind,
  TENANCY_STAGE_KEY,
  tagStage,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Context, Middleware, Next, ScopeNode, Tenant } from '@nextrush/types';
import {
  type Denial,
  type L2StoreCoordinator,
  type MemoryCache,
  type Outcome,
} from './cache.js';
import {
  assertSameSelection,
  buildNarrowedTenant,
  buildTenant,
  findAuthMismatch,
  hasForeignTenant,
  isTenantDiSealed,
  markMounted,
  notifyTenancyInvalidate,
  readOwned,
  rebindAuthIfPresent,
  rebindAuthOnEnter,
  requireOwned,
  storeNarrowedTenant,
  storeTenant,
  type TenantOwner,
} from './context.js';
import {
  abortedError,
  admissionFailedError,
  configError,
  denialError,
  invalidIdError,
  invalidRecordError,
  isTenantError,
  maskedNotFoundError,
  notMountedError,
  refConflictError,
  resolverFailedError,
  scopeMovedError,
  staleTenantError,
  stateConflictError,
  tokenInvalidError,
  wrongCellError,
  wrongRegionError,
} from './errors.js';
import {
  framePath,
  frameRef,
  frameScopeKey,
  isId,
  isRecord,
  isStrictPathExtension,
  pathsEqual,
  readFlag,
  readOptions,
  readPath,
  readRef,
  type SignedTrustHook,
} from './isolation.js';
import {
  createLookupCoordinator,
  readDenial,
  throwIfAborted,
  withDeadline,
} from './lookup.js';
import type {
  NarrowOptions,
  StateCarrier,
  Tenancy,
  TenancyDescription,
  TenancyMiddlewareOptions,
  TenantAdmission,
  TenantEvent,
  TenantLoadOptions,
  TenantLookupInput,
  TenantRef,
  TenantRequest,
  TenantScopeLookupInput,
} from './types.js';

const NOT_FOUND_DENIAL: Denial = Object.freeze({
  code: 'TENANT_NOT_FOUND',
  httpStatus: 404,
  message: undefined,
});

const OWNERS = new WeakMap<object, TenantOwner>();

type Stage = TenantEvent['stage'];

function ignore(): undefined {
  return undefined;
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function nowMs(): number {
  return typeof performance === 'object' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function normalizePath(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) return collapsed.slice(0, -1);
  return collapsed || '/';
}

export function compileSkip(rules: readonly unknown[]): ((req: TenantRequest) => boolean) | undefined {
  if (rules.length === 0) return undefined;
  const exact = new Set<string>();
  const prefixes: string[] = [];
  const predicates: ((req: TenantRequest) => unknown)[] = [];
  for (const rule of rules) {
    if (typeof rule === 'function') {
      predicates.push(rule as (req: TenantRequest) => unknown);
      continue;
    }
    const wildcard = typeof rule === 'string' && rule.endsWith('/*');
    const body = typeof rule === 'string' ? (wildcard ? rule.slice(0, -1) : rule) : '';
    if (!body.startsWith('/') || /[*?#\\]/.test(body) || hasDotSegment(body)) {
      throw configError(
        'Invalid skip rule.',
        'Use an exact path such as "/health", a descendant rule such as "/webhooks/*", or a predicate.'
      );
    }
    const normalized = normalizePath(body);
    if (wildcard) prefixes.push(normalized === '/' ? '/' : `${normalized}/`);
    else exact.add(normalized);
  }
  return (req) => {
    const path = normalizePath(req.path);
    if (exact.has(path)) return true;
    if (!hasDotSegment(path) && prefixes.some((p) => path.length > p.length && path.startsWith(p))) {
      return true;
    }
    return predicates.some((predicate) => predicate(req) === true);
  };
}

export function ownerOfTenancy(tenancy: unknown): TenantOwner {
  const owner = isRecord(tenancy) ? OWNERS.get(tenancy) : undefined;
  if (owner === undefined) {
    throw configError('Expected a Tenancy instance created by defineTenancy().');
  }
  return owner;
}

export function tagTenancyStage(fn: object, owner: TenantOwner): void {
  const stage = fn as Middleware;
  tagStage(stage, StageKind.GUARD);
  tagStageEffects(stage, StageEffects.PARSES_IDENTITY);
  Object.defineProperties(fn, {
    name: { value: owner.name, configurable: true },
    [MIDDLEWARE_NAME_KEY]: { value: owner.name, configurable: true },
    [GUARD_DENY_STATUS_KEY]: { value: owner.masked ? 404 : 403, configurable: true },
    [TENANCY_STAGE_KEY]: { value: true, configurable: true },
  });
}

export interface PipelineConfig<TData, TKind extends string> {
  readonly owner: TenantOwner;
  readonly description: TenancyDescription;
  readonly select: (req: TenantRequest) => TenantRef | undefined;
  readonly signedHooks?: ReadonlyMap<string, SignedTrustHook>;
  readonly resolve: (input: TenantLookupInput<string, TKind>) => unknown;
  readonly resolveScope: ((input: TenantScopeLookupInput<TData, TKind>) => unknown) | undefined;
  readonly validateData: ((data: unknown) => Promise<unknown>) | undefined;
  readonly admit: ((tenant: Tenant<TData, TKind>, req: TenantRequest) => TenantAdmission | Promise<TenantAdmission>) | undefined;
  readonly allowedRegions: ReadonlySet<string> | undefined;
  readonly allowedCells: ReadonlySet<string> | undefined;
  readonly memory: MemoryCache<TData, TKind> | undefined;
  readonly l2: L2StoreCoordinator<TData, TKind> | undefined;
  readonly coalesce: boolean;
  readonly timeoutMs: number;
  readonly maxInFlight: number;
  readonly skip: ((req: TenantRequest) => boolean) | undefined;
  readonly onEvent: ((event: TenantEvent, ctx?: StateCarrier) => unknown) | undefined;
}

export function createTenancyInstance<TData, TKind extends string>(
  cfg: PipelineConfig<TData, TKind>
): Tenancy<TData, TKind> {
  const { owner, onEvent } = cfg;

  const emit = (event: TenantEvent, ctx?: StateCarrier): void => {
    if (onEvent === undefined) return;
    try {
      const result = onEvent(Object.freeze(event), ctx);
      if (isThenable(result)) Promise.resolve(result).catch(ignore);
    } catch {
      return;
    }
  };

  const emitError = (stage: Stage, err: unknown, source?: string, ctx?: StateCarrier): unknown => {
    if (onEvent !== undefined && isNextRushError(err)) {
      emit(
        {
          type: 'error',
          stage,
          ...(source === undefined ? {} : { source }),
          code: err.code,
          httpStatus: err.status,
          reason: err.message,
        },
        ctx
      );
    }
    return err;
  };

  const refuse = (
    type: 'absent' | 'not_found' | 'denied',
    stage: Stage,
    denial: Denial,
    extra: Partial<TenantEvent> = {},
    ctx?: StateCarrier
  ): Error => {
    const { code, httpStatus, message } = denial;
    emit(
      { type, stage, ...extra, code, httpStatus, ...(message === undefined ? {} : { reason: message }) },
      ctx
    );
    if (owner.masked) return maskedNotFoundError();
    const fallback = type === 'denied' ? 'Tenant access denied' : 'Tenant not found';
    return denialError(
      httpStatus,
      code,
      stage === 'auth' ? 'Tenant does not match the authenticated scope' : (message ?? fallback)
    );
  };

  const notifyInvalidate = (tenantId: string | undefined): void | Promise<void> => {
    const a = cfg.memory?.onInvalidate?.(tenantId);
    const b = cfg.l2?.onInvalidate?.(tenantId);
    if (isThenable(a) || isThenable(b)) {
      return Promise.all([a, b]).then(() => undefined);
    }
    return undefined;
  };

  const coordinator = createLookupCoordinator<TData, TKind>({
    owner,
    resolve: cfg.resolve,
    validateData: cfg.validateData,
    memory: cfg.memory,
    l2: cfg.l2,
    coalesce: cfg.coalesce,
    timeoutMs: cfg.timeoutMs,
    maxInFlight: cfg.maxInFlight,
    onEvent: onEvent === undefined ? undefined : (ev) => {
      emit(ev);
    },
  });

  const checkRegionCell = (tenant: Tenant<TData, TKind>, ctx?: StateCarrier): void => {
    if (cfg.allowedRegions !== undefined) {
      if (tenant.region === undefined || !cfg.allowedRegions.has(tenant.region)) {
        const err = wrongRegionError(tenant.region);
        emit(
          {
            type: 'denied',
            stage: 'region',
            tenantId: tenant.tenantId,
            ...(tenant.region === undefined ? {} : { region: tenant.region }),
            ...(tenant.cell === undefined ? {} : { cell: tenant.cell }),
            code: err.code,
            httpStatus: err.status,
            reason: err.message,
          },
          ctx
        );
        throw owner.masked ? maskedNotFoundError() : err;
      }
    }
    if (cfg.allowedCells !== undefined) {
      if (tenant.cell === undefined || !cfg.allowedCells.has(tenant.cell)) {
        const err = wrongCellError(tenant.cell);
        emit(
          {
            type: 'denied',
            stage: 'region',
            tenantId: tenant.tenantId,
            ...(tenant.region === undefined ? {} : { region: tenant.region }),
            ...(tenant.cell === undefined ? {} : { cell: tenant.cell }),
            code: err.code,
            httpStatus: err.status,
            reason: err.message,
          },
          ctx
        );
        throw owner.masked ? maskedNotFoundError() : err;
      }
    }
  };

  const enforceAuth = (req: TenantRequest, tenant: Tenant<TData, TKind>, alreadyRebound = false): void => {
    if (!alreadyRebound) rebindAuthOnEnter(req, tenant);
    const reason = findAuthMismatch(req, tenant);
    if (reason === undefined) return;
    throw refuse(
      'denied',
      'auth',
      { code: 'TENANT_AUTH_MISMATCH', httpStatus: 403, message: reason },
      { tenantId: tenant.tenantId },
      req
    );
  };

  const verifyAdmissionDecision = (req: TenantRequest, tenant: Tenant<TData, TKind>, decision: unknown): void => {
    if (decision === true) return;
    let denial: Denial | undefined;
    if (isRecord(decision)) {
      if (decision.allow === false || decision.status === 'denied') {
        denial = readDenial(decision);
      }
    }
    if (denial === undefined) throw emitError('admit', admissionFailedError(), undefined, req);
    throw refuse('denied', 'admit', denial, { tenantId: tenant.tenantId }, req);
  };

  const announce = (
    type: 'resolved' | 'narrowed',
    stage: 'resolve' | 'narrow',
    tenant: Tenant<TData, TKind>,
    cacheTier: 'l1' | 'l2' | 'scope' | 'origin',
    startedAt: number | undefined,
    source: string | undefined,
    ctx?: StateCarrier
  ): void => {
    if (onEvent === undefined) return;
    emit(
      {
        type,
        stage,
        ...(source === undefined ? {} : { source }),
        tenantId: tenant.tenantId,
        ...(tenant.region === undefined ? {} : { region: tenant.region }),
        ...(tenant.cell === undefined ? {} : { cell: tenant.cell }),
        ...(tenant.version === undefined ? {} : { version: tenant.version }),
        cacheTier,
        cached: cacheTier !== 'origin',
        ...(startedAt === undefined ? {} : { durationMs: nowMs() - startedAt }),
      },
      ctx
    );
  };

  const settleOutcome = (
    outcome: Outcome<TData, TKind>,
    ref: TenantRef,
    cached: boolean,
    ctx?: StateCarrier
  ): Tenant<TData, TKind> => {
    if (outcome.status === 'ok') return outcome.tenant;
    const extra = { source: ref.source, cached };
    throw outcome.status === 'denied'
      ? refuse('denied', 'resolve', outcome, extra, ctx)
      : refuse('not_found', 'resolve', NOT_FOUND_DENIAL, extra, ctx);
  };

  const selectRef = (req: TenantRequest): TenantRef | undefined => {
    try {
      return cfg.select(req);
    } catch (err) {
      throw emitError('select', err, undefined, req);
    }
  };

  const checkAdmissionAsync = async (req: TenantRequest, tenant: Tenant<TData, TKind>): Promise<void> => {
    if (cfg.admit === undefined) return;
    const signal = req.signal;
    if (isAborted(signal)) throw emitError('admit', abortedError(signal?.reason), undefined, req);
    let decision: unknown;
    try {
      decision = cfg.admit(tenant, req);
      if (isThenable(decision)) {
        const work = Promise.resolve(decision).catch((cause: unknown) => {
          throw admissionFailedError(cause);
        });
        decision = await withDeadline(work, cfg.timeoutMs, signal);
      }
    } catch (cause) {
      if (isAborted(signal)) throw emitError('admit', abortedError(signal?.reason), undefined, req);
      throw emitError('admit', isTenantError(cause) ? cause : admissionFailedError(cause), undefined, req);
    }
    if (isAborted(signal)) throw emitError('admit', abortedError(signal?.reason), undefined, req);
    verifyAdmissionDecision(req, tenant, decision);
  };

  const finishAsync = async (
    ctx: Context,
    ref: TenantRef,
    key: string,
    bypassCache: boolean,
    startedAt: number | undefined,
    next: Next
  ): Promise<void> => {
    const signal = ctx.signal;
    const signedHook = cfg.signedHooks?.get(ref.source);
    let tenant: Tenant<TData, TKind>;
    let cacheTier: 'l1' | 'l2' | 'origin';
    if (signedHook !== undefined) {
      let claims: Awaited<ReturnType<SignedTrustHook['verify']>>;
      try {
        claims = await signedHook.verify(ref.value);
      } catch (err) {
        throw emitError('select', err, ref.source, ctx);
      }
      if (signedHook.mode === 'claims') {
        if (claims.data === undefined) {
          throw emitError('select', tokenInvalidError('Claims-mode token is missing data claim'), ref.source, ctx);
        }
        const checkedData =
          cfg.validateData === undefined ? claims.data : await cfg.validateData(claims.data);
        tenant = buildTenant<TData, TKind>(claims.tid, claims.path, checkedData, owner, {
          ...(claims.region === undefined ? {} : { region: claims.region }),
          ...(claims.cell === undefined ? {} : { cell: claims.cell }),
          ...(claims.ver === undefined ? {} : { version: claims.ver }),
        });
        cacheTier = 'origin';
      } else {
        tenant = await tenancy.load(claims.tid, {
          path: claims.path as readonly ScopeNode<TKind>[],
          minVersion: claims.ver,
          actorId: claims.sub,
          signal,
        });
        cacheTier = 'origin';
      }
    } else {
      try {
        const result = await coordinator.lookup(ref, key, signal, { bypassCache });
        cacheTier = result.cacheTier;
        tenant = settleOutcome(result.outcome, ref, cacheTier !== 'origin', ctx);
      } catch (err) {
        throw emitError('resolve', err, ref.source, ctx);
      }
    }
    checkRegionCell(tenant, ctx);
    await checkAdmissionAsync(ctx, tenant);
    enforceAuth(ctx, tenant);
    storeTenant(ctx, tenant, owner, key);
    announce('resolved', 'resolve', tenant, cacheTier, startedAt, ref.source, ctx);
    await next();
  };

  const finishAfterAdmit = async (
    ctx: Context,
    tenant: Tenant<TData, TKind>,
    key: string,
    pendingDecision: PromiseLike<TenantAdmission>,
    startedAt: number | undefined,
    source: string,
    next: Next
  ): Promise<void> => {
    const signal = ctx.signal;
    let decision: unknown;
    try {
      const work = Promise.resolve(pendingDecision).catch((cause: unknown) => {
        throw admissionFailedError(cause);
      });
      decision = await withDeadline(work, cfg.timeoutMs, signal);
    } catch (cause) {
      if (isAborted(signal)) throw emitError('admit', abortedError(signal.reason), source, ctx);
      throw emitError('admit', isTenantError(cause) ? cause : admissionFailedError(cause), source, ctx);
    }
    if (isAborted(signal)) throw emitError('admit', abortedError(signal.reason), source, ctx);
    verifyAdmissionDecision(ctx, tenant, decision);
    enforceAuth(ctx, tenant);
    storeTenant(ctx, tenant, owner, key);
    announce('resolved', 'resolve', tenant, 'l1', startedAt, source, ctx);
    await next();
  };

  const enter = (
    ctx: Context,
    optional: boolean,
    bypassCache: boolean,
    next: Next
  ): void | Promise<void> => {
    const existing = readOwned<TData, TKind>(ctx, owner);
    if (existing !== undefined) {
      const again = selectRef(ctx);
      try {
        if (again === undefined) throw refConflictError();
        assertSameSelection(ctx, frameRef(again));
      } catch (err) {
        throw emitError('select', err, again?.source, ctx);
      }
      enforceAuth(ctx, existing);
      return next();
    }
    if (hasForeignTenant(ctx, owner)) throw stateConflictError();
    const ref = selectRef(ctx);
    if (ref === undefined) {
      if (!optional) throw refuse('absent', 'select', NOT_FOUND_DENIAL, {}, ctx);
      emit({ type: 'absent', stage: 'select' }, ctx);
      markMounted(ctx, owner);
      return next();
    }
    const startedAt = onEvent === undefined ? undefined : nowMs();
    const key = frameRef(ref);

    if (!bypassCache && cfg.memory !== undefined && cfg.signedHooks?.has(ref.source) !== true) {
      const l1Hit = cfg.memory.getSync(key);
      if (l1Hit !== undefined) {
        const tenant = settleOutcome(l1Hit, ref, true, ctx);
        checkRegionCell(tenant, ctx);
        if (cfg.admit !== undefined) {
          let decision: unknown;
          try {
            decision = cfg.admit(tenant, ctx);
          } catch (cause) {
            throw emitError('admit', admissionFailedError(cause), ref.source, ctx);
          }
          if (isThenable(decision)) {
            return finishAfterAdmit(
              ctx,
              tenant,
              key,
              decision as PromiseLike<TenantAdmission>,
              startedAt,
              ref.source,
              next
            );
          }
          verifyAdmissionDecision(ctx, tenant, decision);
        }
        enforceAuth(ctx, tenant);
        storeTenant(ctx, tenant, owner, key);
        announce('resolved', 'resolve', tenant, 'l1', startedAt, ref.source, ctx);
        return next();
      }
    }

    return finishAsync(ctx, ref, key, bypassCache, startedAt, next);
  };

  const resolveScopePath = async (
    tenant: Tenant<TData, TKind>,
    kind: TKind,
    value: string,
    signal: AbortSignal | undefined,
    ctx: StateCarrier,
    scopeKey?: string,
    bypassCache = false
  ): Promise<{ readonly path: readonly ScopeNode<TKind>[]; readonly stale: boolean }> => {
    if (cfg.resolveScope === undefined) {
      throw configError(
        'narrow() requires .resolveScope(...) on defineTenancy().',
        'Add .resolveScope(({ tenant, kind, value, signal }) => [...tenant.path, { kind, id: value }]).'
      );
    }
    const resolveScope = cfg.resolveScope;
    const key = scopeKey ?? frameScopeKey(tenant.tenantId, tenant.version, tenant.path, kind, value);
    let result: { readonly outcome: import('./lookup.js').ScopeOutcome<TKind>; readonly stale: boolean };
    try {
      result = await coordinator.lookupScope(
        key,
        async (sharedSignal) => {
          let raw: unknown;
          try {
            raw = await resolveScope({ tenant, kind, value, signal: sharedSignal });
          } catch (cause) {
            throw isTenantError(cause) ? cause : resolverFailedError(cause);
          }
          if (raw === undefined || raw === null) {
            return { status: 'not_found' };
          }
          if (isRecord(raw) && raw.status === 'not_found') {
            return { status: 'not_found' };
          }
          if (isRecord(raw) && raw.status === 'denied') {
            const denial = readDenial(raw);
            if (denial === undefined) throw invalidRecordError('resolveScope() returned an invalid denial');
            return { status: 'denied', ...denial };
          }
          const nextPath = readPath<TKind>(raw);
          if (nextPath === undefined || !isStrictPathExtension(tenant.path, nextPath, kind)) {
            throw invalidRecordError('resolveScope() must return a strictly monotonic path extension ending in the requested kind');
          }
          return { status: 'ok', path: nextPath };
        },
        signal,
        bypassCache
      );
    } catch (cause) {
      if (signal?.aborted === true) throw emitError('narrow', abortedError(signal.reason), undefined, ctx);
      throw emitError('narrow', isTenantError(cause) ? cause : resolverFailedError(cause), undefined, ctx);
    }
    if (result.outcome.status === 'not_found') {
      throw refuse('not_found', 'narrow', NOT_FOUND_DENIAL, { tenantId: tenant.tenantId }, ctx);
    }
    if (result.outcome.status === 'denied') {
      throw refuse('denied', 'narrow', result.outcome, { tenantId: tenant.tenantId }, ctx);
    }
    return { path: result.outcome.path, stale: result.stale };
  };

  const finishNarrowAfterAdmit = async (
    ctx: Context,
    narrowed: Tenant<TData, TKind>,
    pendingDecision: PromiseLike<TenantAdmission>,
    cacheTier: 'scope' | 'origin',
    startedAt: number | undefined,
    next: Next
  ): Promise<void> => {
    const signal = ctx.signal;
    let decision: unknown;
    try {
      const work = Promise.resolve(pendingDecision).catch((cause: unknown) => {
        throw admissionFailedError(cause);
      });
      decision = await withDeadline(work, cfg.timeoutMs, signal);
    } catch (cause) {
      if (isAborted(signal)) throw emitError('admit', abortedError(signal.reason), undefined, ctx);
      throw emitError('admit', isTenantError(cause) ? cause : admissionFailedError(cause), undefined, ctx);
    }
    if (isAborted(signal)) throw emitError('admit', abortedError(signal.reason), undefined, ctx);
    verifyAdmissionDecision(ctx, narrowed, decision);
    rebindAuthIfPresent(ctx, narrowed);
    enforceAuth(ctx, narrowed, true);
    storeNarrowedTenant(ctx, narrowed, owner);
    announce('narrowed', 'narrow', narrowed, cacheTier, startedAt, undefined, ctx);
    await next();
  };

  const applyNarrowed = (
    ctx: Context,
    root: Tenant<TData, TKind>,
    nextPath: readonly ScopeNode<TKind>[],
    cacheTier: 'scope' | 'origin',
    startedAt: number | undefined,
    next: Next
  ): void | Promise<void> => {
    const narrowed = buildNarrowedTenant<TData, TKind>(root, nextPath, owner);
    if (cfg.admit !== undefined) {
      let decision: unknown;
      try {
        decision = cfg.admit(narrowed, ctx);
      } catch (cause) {
        throw emitError('admit', admissionFailedError(cause), undefined, ctx);
      }
      if (isThenable(decision)) {
        return finishNarrowAfterAdmit(
          ctx,
          narrowed,
          decision as PromiseLike<TenantAdmission>,
          cacheTier,
          startedAt,
          next
        );
      }
      verifyAdmissionDecision(ctx, narrowed, decision);
    }
    rebindAuthIfPresent(ctx, narrowed);
    enforceAuth(ctx, narrowed, true);
    storeNarrowedTenant(ctx, narrowed, owner);
    announce('narrowed', 'narrow', narrowed, cacheTier, startedAt, undefined, ctx);
    return next();
  };

  const tenancy: Tenancy<TData, TKind> = Object.freeze({
    middleware(mwOptions?: TenancyMiddlewareOptions): Middleware {
      const opts = readOptions(mwOptions, 'middleware()');
      const optional = readFlag(opts.optional, 'optional', false);
      const bypassCache = readFlag(opts.bypassCache, 'bypassCache', false);
      const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> => {
        if (cfg.skip?.(ctx) === true) {
          markMounted(ctx, owner);
          return next();
        }
        return enter(ctx, optional, bypassCache, next);
      };
      tagTenancyStage(mw, owner);
      return mw;
    },

    narrow(
      kind: TKind,
      paramOrSelector: string | ((req: TenantRequest) => string | undefined),
      narrowOptions?: NarrowOptions
    ): Middleware {
      if (!isId(kind)) throw configError('narrow() kind must be a valid identifier.');
      if (typeof paramOrSelector !== 'string' && typeof paramOrSelector !== 'function') {
        throw configError('narrow() requires a route param name or selector function.');
      }
      const opts = readOptions(narrowOptions, 'narrow()');
      const optional = readFlag(opts.optional, 'optional', false);
      const bypassCache = readFlag(opts.bypassCache, 'bypassCache', false);

      const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> => {
        const root = readOwned<TData, TKind>(ctx, owner);
        if (root === undefined) throw notMountedError();
        if (isTenantDiSealed(ctx)) throw stateConflictError();

        const rawValue =
          typeof paramOrSelector === 'string'
            ? (isRecord(ctx.params) && Object.hasOwn(ctx.params, paramOrSelector)
                ? ctx.params[paramOrSelector]
                : undefined)
            : paramOrSelector(ctx);

        if (rawValue === undefined) {
          if (optional) return next();
          throw configError(`narrow("${kind}") could not read scope parameter.`);
        }
        if (!isId(rawValue)) throw invalidIdError('Invalid scope identifier');

        const startedAt = onEvent === undefined ? undefined : nowMs();
        const scopeKey = frameScopeKey(root.tenantId, root.version, root.path, kind, rawValue);
        if (!bypassCache && cfg.memory !== undefined) {
          const hit = cfg.memory.getScopeSync(scopeKey);
          if (hit !== undefined) {
            return applyNarrowed(ctx, root, hit, 'scope', startedAt, next);
          }
        }
        return resolveScopePath(root, kind, rawValue, ctx.signal, ctx, scopeKey, bypassCache).then((res) => {
          if (cfg.memory !== undefined && !res.stale) cfg.memory.setScope(scopeKey, root.tenantId, res.path);
          return applyNarrowed(ctx, root, res.path, 'origin', startedAt, next);
        });
      };
      tagTenancyStage(mw, owner);
      return mw;
    },

    async resolve(ref: TenantRef, signal?: AbortSignal): Promise<Tenant<TData, TKind>> {
      const checked = readRef(ref);
      const startedAt = onEvent === undefined ? undefined : nowMs();
      const result = await coordinator.lookup(checked, frameRef(checked), signal);
      const tenant = settleOutcome(result.outcome, checked, result.cacheTier !== 'origin');
      checkRegionCell(tenant);
      announce('resolved', 'resolve', tenant, result.cacheTier, startedAt, checked.source);
      return tenant;
    },

    async load(tenantId: string, loadOpts?: TenantLoadOptions<TKind>): Promise<Tenant<TData, TKind>> {
      if (!isId(tenantId)) throw invalidIdError('Invalid tenantId for load()');
      const signal = loadOpts?.signal;
      throwIfAborted(signal);
      const ref: TenantRef = { source: 'load', value: tenantId };
      const requestedPath = loadOpts?.path !== undefined && loadOpts.path.length > 0
        ? readPath<TKind>(loadOpts.path)
        : undefined;
      if (loadOpts?.path !== undefined && loadOpts.path.length > 0 && requestedPath === undefined) {
        throw invalidIdError('Invalid path for load()');
      }
      const key = requestedPath === undefined ? frameRef(ref) : `${frameRef(ref)}${framePath(requestedPath)}`;
      const minVersion = loadOpts?.minVersion;
      const startedAt = onEvent === undefined ? undefined : nowMs();

      let result = await coordinator.lookup(ref, key, signal, {
        path: loadOpts?.path,
        minVersion,
        actorId: loadOpts?.actorId,
      });
      let tenant = settleOutcome(result.outcome, ref, result.cacheTier !== 'origin');

      if (minVersion !== undefined && (tenant.version === undefined || tenant.version < minVersion)) {
        result = await coordinator.lookup(ref, key, signal, {
          bypassCache: true,
          writeL2: true,
          path: loadOpts?.path,
          minVersion,
          actorId: loadOpts?.actorId,
        });
        tenant = settleOutcome(result.outcome, ref, false);
        if (tenant.version === undefined || tenant.version < minVersion) {
          throw staleTenantError(tenantId, minVersion, tenant.version);
        }
      }

      checkRegionCell(tenant);

      if (loadOpts?.path !== undefined && loadOpts.path.length > 0) {
        const expected = readPath<TKind>(loadOpts.path);
        if (expected === undefined) throw invalidIdError('Invalid path for load()');
        if (cfg.resolveScope !== undefined) {
          let current: Tenant<TData, TKind> = tenant;
          try {
            for (const node of expected) {
              const extended = await resolveScopePath(current, node.kind, node.id, signal, { state: {} });
              current = buildNarrowedTenant<TData, TKind>(tenant, extended.path, owner);
            }
          } catch (err) {
            if (isTenantError(err) && err.code === 'TENANT_INVALID_RECORD') {
              throw scopeMovedError(tenantId);
            }
            throw err;
          }
          if (!pathsEqual(current.path, expected)) {
            throw scopeMovedError(tenantId);
          }
          tenant = current;
        } else if (!pathsEqual(tenant.path, expected)) {
          throw scopeMovedError(tenantId);
        }
      }

      announce('resolved', 'resolve', tenant, result.cacheTier, startedAt, 'load');
      return tenant;
    },

    get: (ctx: StateCarrier) => readOwned<TData, TKind>(ctx, owner),
    require: (ctx: StateCarrier) => requireOwned<TData, TKind>(ctx, owner),

    invalidate(tenantId?: string): void | Promise<void> {
      coordinator.bumpGeneration();
      const cutoff = coordinator.generation();
      coordinator.clearInFlight();
      cfg.memory?.invalidateLocal(tenantId);
      notifyTenancyInvalidate(tenancy, tenantId);
      if (cfg.l2 !== undefined) {
        const l2 = cfg.l2;
        const draining = coordinator.drainWrites(tenantId, cutoff);
        const clearL2 = (): Promise<void> => l2.invalidate(tenantId).then(() => notifyInvalidate(tenantId));
        return draining === undefined ? clearL2() : draining.then(clearL2);
      }
      return notifyInvalidate(tenantId);
    },

    invalidateLocal(tenantId?: string): void {
      coordinator.bumpGeneration();
      coordinator.clearInFlight();
      cfg.memory?.invalidateLocal(tenantId);
      notifyTenancyInvalidate(tenancy, tenantId);
    },

    invalidateLookup(ref: TenantRef): void | Promise<void> {
      const checked = readRef(ref);
      const key = frameRef(checked);
      const cached = cfg.memory?.getSync(key);
      const cachedTenantId = cached?.status === 'ok' ? cached.tenant.tenantId : undefined;
      coordinator.bumpGeneration();
      const cutoff = coordinator.generation();
      coordinator.clearInFlightKey(key);
      cfg.memory?.invalidateKey(key);
      if (cfg.l2 === undefined) return undefined;
      const l2 = cfg.l2;
      if (cachedTenantId !== undefined) {
        const draining = coordinator.drainWrites(cachedTenantId, cutoff);
        const clearL2 = (): Promise<void> => l2.invalidate(cachedTenantId);
        return draining === undefined ? clearL2() : draining.then(clearL2);
      }
      return l2
        .get(key, owner, cfg.validateData, ignore)
        .then((hit) => {
          if (hit?.status === 'ok') {
            return l2.invalidate(hit.tenant.tenantId);
          }
          return undefined;
        });
    },

    invalidateLookupLocal(ref: TenantRef): void {
      const checked = readRef(ref);
      const key = frameRef(checked);
      coordinator.bumpGeneration();
      coordinator.clearInFlightKey(key);
      cfg.memory?.invalidateKey(key);
    },

    describe: () => cfg.description,
  });

  OWNERS.set(tenancy, owner);
  return tenancy;
}
