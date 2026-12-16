import { NextRushError } from '@nextrush/errors';
import { RouteCaps, StageKind, type CompiledAppIR, type CompiledRouteIR } from '@nextrush/types';

export interface VerifyIRContext {
  readonly syncDispatchSafe?: boolean;
  readonly hasGlobalFallback?: boolean;
}

function failInvariant(id: string, detail: string, fix: string): never {
  throw new NextRushError(`${id}: ${detail}`, {
    status: 500,
    code: 'NR_IR_INVARIANT_VIOLATION',
    details: { invariant: id },
    fix,
  });
}

function verifyRouteInvariants(route: CompiledRouteIR): void {
  let handlerCount = 0;
  let seenHandler = false;
  let hasOnion = false;
  for (const stage of route.stages) {
    if (stage.kind === StageKind.HANDLER) {
      handlerCount++;
      seenHandler = true;
    } else if (stage.kind === StageKind.ONION) {
      hasOnion = true;
      if (seenHandler) {
        failInvariant(
          'IR-INV-01',
          `Route ${route.method} ${route.pattern} has an ONION stage after HANDLER.`,
          'Place onion middleware stages before the terminal HANDLER stage.'
        );
      }
    }
  }
  if (handlerCount < 1) {
    failInvariant(
      'IR-INV-01',
      `Route ${route.method} ${route.pattern} is missing a terminal HANDLER stage.`,
      'Ensure every CompiledRouteIR includes a StageKind.HANDLER stage.'
    );
  }

  const segLen = route.staticSegments.length;
  for (const param of route.params) {
    if (
      param.segmentIndex < 0 ||
      param.segmentIndex >= segLen ||
      (!route.isWildcard && route.staticSegments[param.segmentIndex] !== null)
    ) {
      failInvariant(
        'IR-INV-02',
        `Route ${route.method} ${route.pattern} param "${param.name}" segmentIndex ${String(param.segmentIndex)} does not align with staticSegments.`,
        'Recompile route params and staticSegments from the router pattern.'
      );
    }
  }

  const hasOnionCap = (route.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0;
  if (hasOnionCap && route.executionTier !== 'tier1-onion') {
    failInvariant(
      'IR-INV-03',
      `Route ${route.method} ${route.pattern} has HAS_ONION_WRAPPER cap with executionTier "${route.executionTier}".`,
      'Set executionTier to "tier1-onion" when HAS_ONION_WRAPPER is present.'
    );
  }
  if (route.executionTier === 'route-first-lean' && (hasOnionCap || hasOnion)) {
    failInvariant(
      'IR-INV-03',
      `Route ${route.method} ${route.pattern} uses "route-first-lean" despite onion stages.`,
      'Promote executionTier to "tier1-onion" when onion stages are present.'
    );
  }

  const isAny = (route as { readonly isAnyMethod?: boolean }).isAnyMethod === true;
  if (isAny && route.allowHeader.length === 0) {
    failInvariant(
      'IR-INV-04',
      `Route ${route.method} ${route.pattern} marks isAnyMethod without an allowHeader.`,
      'Populate allowHeader for any-method routes.'
    );
  }
}

export function verifyIR(ir: CompiledAppIR, ctx?: VerifyIRContext): void {
  if ((ir as { irSchemaVersion?: unknown }).irSchemaVersion !== 1) {
    failInvariant(
      'IR-INV-06',
      `Expected CompiledAppIR.irSchemaVersion === 1, received ${String((ir as { irSchemaVersion?: unknown }).irSchemaVersion)}.`,
      'Preserve irSchemaVersion: 1 across all IR transformations.'
    );
  }

  if (ctx?.syncDispatchSafe === true && (ir.hasTelemetry || ctx.hasGlobalFallback === true)) {
    failInvariant(
      'IR-INV-05',
      'syncDispatchSafe cannot be true when telemetry or global fallback stages are active.',
      'Disable syncDispatchSafe whenever hasTelemetry or hasGlobalFallback is true.'
    );
  }

  for (const route of ir.routes) {
    verifyRouteInvariants(route);
  }
}
