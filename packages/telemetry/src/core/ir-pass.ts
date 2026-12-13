import {
  RouteCaps,
  type CompiledAppIR,
  type CompiledRouteIR,
  type TelemetryObserver,
} from '@nextrush/types';

export interface TelemetryIRPassResult {
  readonly ir: CompiledAppIR;
  readonly routeCount: number;
  readonly tracedRouteCount: number;
}

export function applyTelemetryIRPass(
  ir: CompiledAppIR,
  _observer: TelemetryObserver | undefined
): TelemetryIRPassResult {
  if (_observer === undefined) {
    return { ir, routeCount: ir.routes.length, tracedRouteCount: 0 };
  }

  let tracedRouteCount = 0;
  const routes: CompiledRouteIR[] = new Array<CompiledRouteIR>(ir.routes.length);
  for (let i = 0; i < ir.routes.length; i++) {
    const r = ir.routes[i]!;
    const traceDisabled =
      r.metadata !== undefined &&
      (r.metadata as unknown as Record<string, unknown>)['trace'] === false;
    if (traceDisabled) {
      routes[i] = r;
      continue;
    }
    tracedRouteCount++;
    const caps = r.caps | RouteCaps.HAS_TELEMETRY;
    routes[i] = {
      ...r,
      caps,
      executionTier: r.executionTier === 'bun-native' || r.executionTier === 'route-first-lean'
        ? 'tier1-direct'
        : r.executionTier,
    };
  }

  return {
    ir: {
      ...ir,
      hasTelemetry: true,
      routes,
    },
    routeCount: routes.length,
    tracedRouteCount,
  };
}
