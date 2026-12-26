import { StageKind } from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledSlot,
  Context,
  HttpMethod,
  Middleware,
  StageIR,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { appendStagesWithAfter, composePipeline } from '@nextrush/stage/exec';
import type { MountSegmentPlan } from './dispatch-plan';
import {
  clearGuardMatchCache as deleteGuardMatchCache,
  applyCachedMatch,
  getFoldedPrefixes,
  getGuardMatchCache,
  guardOwnsRouteWithPrefixes,
  setGuardMatchCache,
  type CanonicalCarrier,
} from './dispatch-guard-cache';
import { markDotSegmentReject, resolveMatchOnly } from './dispatch-path-helpers';

export interface GuardedVariantInput {
  readonly guardSegments: readonly MountSegmentPlan[];
  readonly rootPreStages: readonly StageIR[];
  readonly matcher: CompiledMatcher;
  readonly caseSensitive: boolean;
  readonly hasUnsafeStatic: boolean;
  readonly skipCleanStatic: boolean;
  readonly warnDoubleResponse: boolean;
  readonly emptyParams: Record<string, string>;
  readonly baseSlotsById: (CompiledSlot | undefined)[];
  readonly resolveStaticSlot: (method: HttpMethod, path: string) => CompiledSlot | undefined;
  readonly resolveOverflowOrDenseSlot: (route: CompiledSlot['route']) => CompiledSlot | undefined;
  readonly execMatchedSlot: (ctx: Context, slot: CompiledSlot) => Promise<void>;
  readonly dispatchTerminal: (ctx: Context) => Promise<void>;
  readonly dispatchMiss: (ctx: Context) => Promise<void>;
}

function hasAfterInStages(stages: readonly StageIR[]): boolean {
  for (const s of stages) {
    if (s.kind === StageKind.AFTER) return true;
  }
  return false;
}

export function compileGuardedVariant(input: GuardedVariantInput): (ctx: Context) => Promise<void> {
  const {
    guardSegments,
    rootPreStages,
    matcher,
    caseSensitive,
    hasUnsafeStatic,
    skipCleanStatic,
    warnDoubleResponse,
    emptyParams,
    baseSlotsById,
    resolveStaticSlot,
    resolveOverflowOrDenseSlot,
    execMatchedSlot,
    dispatchTerminal,
    dispatchMiss,
  } = input;

  const tailHasAfter = new Array<boolean>(guardSegments.length);
  let runningAfter = hasAfterInStages(rootPreStages);
  const rootHasAfter = runningAfter;
  for (let si = guardSegments.length - 1; si >= 0; si--) {
    tailHasAfter[si] = runningAfter;
    if (!runningAfter && hasAfterInStages(guardSegments[si]!.preStages)) {
      runningAfter = true;
    }
  }

  const useGuardCache = guardSegments.length > 1;
  const clearGuardCache = (c: Context): void => {
    if (useGuardCache) deleteGuardMatchCache(c);
  };
  const storeMatchCache = (
    carrier: CanonicalCarrier,
    inputMethod: HttpMethod,
    inputPath: string,
    slot: CompiledSlot | undefined,
    canonicalPath: string,
    originalPath: string | undefined,
    params: Record<string, string>
  ): void => {
    if (!useGuardCache) return;
    setGuardMatchCache(
      carrier,
      inputMethod,
      inputPath,
      slot,
      canonicalPath,
      originalPath,
      params,
      carrier._canonicalValuePath,
      carrier._canonicalForPath
    );
  };

  const fns: Middleware[] = [];
  for (let si = 0; si < guardSegments.length; si++) {
    const seg = guardSegments[si]!;
    const downstreamAfter = tailHasAfter[si] ?? false;
    appendStagesWithAfter(fns, seg.preStages, downstreamAfter);
    const assignment = seg.assignment;
    const foldedPrefixes = getFoldedPrefixes(assignment);
    fns.push((ctx: Context, next?: () => Promise<void>): Promise<void> => {
      if (ctx.responded) {
        return downstreamAfter && next !== undefined ? next() : RESOLVED_PROMISE;
      }
      const carrier = ctx as CanonicalCarrier;
      const method = ctx.method;
      const path = ctx.path;
      if (useGuardCache) {
        const cached = getGuardMatchCache(ctx);
        if (cached?.inputMethod === method && cached.inputPath === path) {
          if (
            cached.slot !== undefined &&
            guardOwnsRouteWithPrefixes(assignment, cached.slot.route, foldedPrefixes)
          ) {
            deleteGuardMatchCache(ctx);
            applyCachedMatch(carrier, cached);
            return execMatchedSlot(ctx, cached.slot);
          }
          return next !== undefined ? next() : RESOLVED_PROMISE;
        }
      }
      if (!hasUnsafeStatic) {
        const staticSlot = resolveStaticSlot(method, path);
        if (staticSlot !== undefined) {
          if (guardOwnsRouteWithPrefixes(assignment, staticSlot.route, foldedPrefixes)) {
            clearGuardCache(ctx);
            if (ctx.originalPath === ctx.path) {
              (ctx as { originalPath: string }).originalPath = path;
            }
            ctx.params = emptyParams;
            return execMatchedSlot(ctx, staticSlot);
          }
          storeMatchCache(
            carrier,
            method,
            path,
            staticSlot,
            path,
            ctx.originalPath === ctx.path ? path : ctx.originalPath,
            emptyParams
          );
          return next !== undefined ? next() : RESOLVED_PROMISE;
        }
      }
      if (matcher.matchRouteId === undefined) {
        const res = resolveMatchOnly(method, path, matcher, caseSensitive);
        if (res.rejected) {
          clearGuardCache(ctx);
          return markDotSegmentReject(ctx);
        }
        const resolved =
          res.hit !== null ? resolveOverflowOrDenseSlot(res.hit.route) : undefined;
        if (
          resolved !== undefined &&
          guardOwnsRouteWithPrefixes(assignment, resolved.route, foldedPrefixes)
        ) {
          clearGuardCache(ctx);
          if (ctx.originalPath === ctx.path) {
            (ctx as { originalPath: string }).originalPath = path;
          }
          if (ctx.path !== res.canonicalPath) {
            (ctx as { path: string }).path = res.canonicalPath;
          }
          (ctx as { params: Record<string, string> }).params = res.hit!.params;
          return execMatchedSlot(ctx, resolved);
        }
        storeMatchCache(
          carrier,
          method,
          path,
          resolved,
          res.canonicalPath,
          ctx.originalPath === ctx.path ? path : ctx.originalPath,
          res.hit !== null ? res.hit.params : ctx.params
        );
      } else {
        const prevPath = ctx.path;
        const prevOrig = ctx.originalPath;
        const prevParams = ctx.params;
        const prevCanonicalValuePath = carrier._canonicalValuePath;
        const prevCanonicalForPath = carrier._canonicalForPath;
        const id = matcher.matchRouteId(method, path, ctx, skipCleanStatic);
        if (id === -2) {
          clearGuardCache(ctx);
          return markDotSegmentReject(ctx);
        }
        let resolved: CompiledSlot | undefined;
        if (id >= 2) {
          resolved = baseSlotsById[id];
        } else if (id === -3) {
          const matchPath =
            carrier._canonicalForPath === path && carrier._canonicalValuePath !== undefined
              ? carrier._canonicalValuePath
              : path;
          const hit = matcher.match(method, matchPath);
          if (hit !== null) {
            resolved = resolveOverflowOrDenseSlot(hit.route);
            if (resolved !== undefined) {
              (ctx as { params: Record<string, string> }).params = hit.params;
            }
          }
        }
        if (
          resolved !== undefined &&
          guardOwnsRouteWithPrefixes(assignment, resolved.route, foldedPrefixes)
        ) {
          clearGuardCache(ctx);
          return execMatchedSlot(ctx, resolved);
        }
        storeMatchCache(
          carrier,
          method,
          path,
          resolved,
          ctx.path,
          ctx.originalPath,
          ctx.params
        );
        if (ctx.path !== prevPath) {
          (ctx as { path: string }).path = prevPath;
        }
        if (ctx.originalPath !== prevOrig) {
          (ctx as { originalPath?: string }).originalPath = prevOrig;
        }
        if (ctx.params !== prevParams) {
          (ctx as { params: Record<string, string> }).params = prevParams;
        }
        if (carrier._canonicalValuePath !== prevCanonicalValuePath) {
          carrier._canonicalValuePath = prevCanonicalValuePath;
        }
        if (carrier._canonicalForPath !== prevCanonicalForPath) {
          carrier._canonicalForPath = prevCanonicalForPath;
        }
      }
      return next !== undefined ? next() : RESOLVED_PROMISE;
    });
  }

  const dispatchTerminalGuarded = (ctx: Context): Promise<void> => {
    if (useGuardCache) {
      const cached = getGuardMatchCache(ctx);
      if (cached !== undefined) {
        deleteGuardMatchCache(ctx);
        if (cached.inputMethod === ctx.method && cached.inputPath === ctx.path) {
          if (cached.slot !== undefined) {
            applyCachedMatch(ctx, cached);
            return execMatchedSlot(ctx, cached.slot);
          }
          return dispatchMiss(ctx);
        }
      }
    }
    return dispatchTerminal(ctx);
  };

  appendStagesWithAfter(fns, rootPreStages, false);
  fns.push(
    rootHasAfter || runningAfter
      ? (ctx: Context): Promise<void> =>
          ctx.responded ? RESOLVED_PROMISE : dispatchTerminalGuarded(ctx)
      : dispatchTerminalGuarded
  );
  return composePipeline(fns, warnDoubleResponse, true);
}
