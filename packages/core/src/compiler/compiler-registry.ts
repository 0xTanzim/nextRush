import { NextRushError } from '@nextrush/errors';
import type {
  CompiledAppIR,
  Context,
  GlobalStackStages,
  InlineRouteContract,
  RouteEntry,
  TelemetryEnvelopeHooks,
  TelemetryObserver,
} from '@nextrush/types';
import type { GlobalStackModel } from './dispatch-plan';
import type { PlanObserver, SealedPlan } from './plan-builder';

export interface TelemetryEnvelopePluginOptions {
  readonly observer: TelemetryObserver;
  readonly hooks?: TelemetryEnvelopeHooks;
  readonly runnerManagedErrors?: boolean;
  readonly isProduction?: boolean;
}

export interface ColdCompilerPlugin {
  readonly runPlanObservers: (
    initialIr: CompiledAppIR,
    observers: readonly PlanObserver[],
    context: {
      readonly app: unknown;
      readonly stackStages: GlobalStackStages;
      readonly stackModel?: GlobalStackModel;
      readonly hasGlobalFallback?: boolean;
      readonly syncDispatchSafe?: boolean;
    }
  ) => SealedPlan;
  readonly defaultPlanObservers: readonly PlanObserver[];
  readonly createTelemetryEnvelope: (
    options: TelemetryEnvelopePluginOptions
  ) => (inner: (ctx: Context) => Promise<void>) => (ctx: Context) => Promise<void>;
  readonly readTelemetryCarrier: (ctx: Context) => { readonly token: unknown } | undefined;
  readonly finalizeTelemetryCarrier: (ctx: Context, statusCode: number, error?: unknown) => void;
  readonly expandInlineContractEntries: (
    entries: readonly (RouteEntry | InlineRouteContract)[]
  ) => RouteEntry[];
}

let registeredPlugin: ColdCompilerPlugin | undefined;

export function registerCompilerPlugin(plugin: ColdCompilerPlugin): void {
  registeredPlugin = plugin;
}

export function getCompilerPlugin(): ColdCompilerPlugin | undefined {
  return registeredPlugin;
}

export function requireCompilerPlugin(feature: string): ColdCompilerPlugin {
  if (registeredPlugin === undefined) {
    throw new NextRushError(
      `Cold compiler plugin is not registered; required for ${feature}.`,
      {
        status: 500,
        code: 'NR_COMPILER_NOT_REGISTERED',
        fix: "Import and call registerCompiler() from '@nextrush/core/compiler' (or use compileWithPlanBuilder()) before using plan observers, telemetry, or inline route contracts.",
      }
    );
  }
  return registeredPlugin;
}
