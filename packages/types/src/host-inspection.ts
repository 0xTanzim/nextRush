import type { CompiledApp, CompiledAppIR, CompiledRouteIR } from './app-ir';
import type { TelemetryObserver } from './telemetry';

export interface HostInspectionRouterOptions {
  readonly prefix: string;
  readonly caseSensitive: boolean;
  readonly strict: boolean;
  readonly decode: boolean;
}

export interface HostInspectionPort {
  readonly routerOptions: HostInspectionRouterOptions;
  readonly telemetryObserver: TelemetryObserver | undefined;
  getCompiledRoutes(): readonly CompiledRouteIR[];
  compileWithObservers(
    extra?: readonly unknown[],
    options?: { readonly runnerManagedErrors?: boolean }
  ): CompiledApp & { readonly ir: CompiledAppIR };
}
