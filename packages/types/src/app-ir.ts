import type { Context, Middleware, RouteHandler } from './context';
import type { HttpMethod } from './http';
import type { RouteAuthPolicy, RouteMetadata } from './route-metadata';
import type { SourceOrigin } from './ax';
import type { StandardSchemaV1 } from './standard-schema';

export const RouteCaps = {
  NONE: 0,
  NEEDS_PARAMS: 1 << 0,
  HAS_ONION_WRAPPER: 1 << 1,
  HAS_TELEMETRY: 1 << 2,
} as const;

export const ROUTE_CAPS_ALL_MASK = 0x07 as const;

export type RouteCapsMask = number;

export const StageKind = {
  ONION: 0,
  BEFORE: 1,
  GUARD: 2,
  BODY: 3,
  VALIDATE: 4,
  HANDLER: 5,
  AFTER: 6,
  FILTER: 7,
} as const;

export type StageKindValue = (typeof StageKind)[keyof typeof StageKind];

export const STAGE_KIND: unique symbol = Symbol.for('nextrush.stageKind');

export const ROUTE_PATH_RESTORE_KEY: unique symbol = Symbol.for('nr.routePathRestore');

export type ParamConstraintKind = 'int' | 'uuid' | 'slug' | 'alpha' | 'alnum' | 'enum';

export type ParamConstraintIR =
  | { readonly kind: 'enum'; readonly raw: string; readonly values: readonly string[] }
  | {
      readonly kind: Exclude<ParamConstraintKind, 'enum'>;
      readonly raw: string;
      readonly values?: undefined;
    };

export interface ParamDescriptorIR {
  readonly name: string;
  readonly segmentIndex: number;
  readonly constraint?: ParamConstraintIR;
}

export const StageEffects = {
  NONE: 0,
  PARSES_IDENTITY: 1 << 0,
  ENFORCES_AUTHN: 1 << 1,
  ENFORCES_AUTHZ: 1 << 2,
  VALIDATES_INPUT: 1 << 3,
  RATE_LIMITS: 1 << 4,
  HARDENS_HTTP: 1 << 5,
  READS_BODY: 1 << 6,
} as const;

export const STAGE_EFFECTS_ALL_MASK = 0x7f as const;
export const EFFECTS_FORBIDDEN_AFTER_HANDLER = 0x5f as const;
export const SECURITY_CORE_EFFECTS_MASK: StageEffectsMask =
  StageEffects.ENFORCES_AUTHN |
  StageEffects.ENFORCES_AUTHZ;
export const SECURITY_PARITY_EFFECTS_MASK: StageEffectsMask =
  SECURITY_CORE_EFFECTS_MASK |
  StageEffects.RATE_LIMITS |
  StageEffects.VALIDATES_INPUT;
export const SECURITY_OBSERVED_EFFECTS_MASK: StageEffectsMask =
  SECURITY_PARITY_EFFECTS_MASK |
  StageEffects.PARSES_IDENTITY |
  StageEffects.HARDENS_HTTP;
export const SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK: StageEffectsMask =
  SECURITY_CORE_EFFECTS_MASK |
  StageEffects.PARSES_IDENTITY |
  StageEffects.RATE_LIMITS;

export type StageEffectsMask = number;

export const STAGE_EFFECTS: unique symbol = Symbol.for('nextrush.stageEffects');

export const SECURITY_CAPABILITIES = [
  'cors',
  'csrf',
  'authn',
  'authz',
  'webhook-hmac',
  'rate-limit',
  'body-limit',
] as const;

export type SecurityCapability = (typeof SECURITY_CAPABILITIES)[number];

export const STAGE_SECURITY_CAPABILITIES: unique symbol = Symbol.for(
  'nextrush.stageSecurityCapabilities'
);

export interface StageIR {
  readonly kind: StageKindValue;
  readonly name: string;
  readonly fn: Middleware;
  readonly category?: string;
  readonly skipOnBodyless?: boolean;
  readonly effects?: StageEffectsMask;
  readonly securityCapabilities?: readonly SecurityCapability[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export const EXECUTION_TIERS = [
  'route-first-lean',
  'tier1-direct',
  'tier1-onion',
] as const;

export type ExecutionTier = (typeof EXECUTION_TIERS)[number];

export interface InlineRouteContract {
  readonly body?: StandardSchemaV1;
  readonly query?: StandardSchemaV1;
  readonly params?: StandardSchemaV1;
  readonly headers?: StandardSchemaV1;
  readonly response?: Readonly<Record<number, StandardSchemaV1>>;
  readonly statusCode?: number;
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly deprecated?: boolean;
  readonly visibility?: 'public' | 'internal';
  readonly acceptQuery?: readonly string[];
  readonly trace?: false | string;
  readonly authPolicy?: RouteAuthPolicy;
}

export interface CompiledRouteIR {
  readonly id: number;
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly mountOrdinal?: number;
  readonly groupPrefix?: string;
  readonly isAnyMethod?: boolean;
  readonly staticSegments: readonly (string | null)[];
  readonly params: readonly ParamDescriptorIR[];
  readonly isWildcard: boolean;
  readonly allowHeader: string;
  readonly acceptQuery?: readonly string[];
  readonly caps: RouteCapsMask;
  readonly executionTier: ExecutionTier;
  readonly stages: readonly StageIR[];
  readonly handler: RouteHandler;
  readonly metadata?: RouteMetadata;
  readonly origin?: SourceOrigin;
  readonly autoHead: boolean;
}

export interface CompiledAppIR {
  readonly irSchemaVersion: typeof CURRENT_IR_SCHEMA_VERSION;
  readonly routes: readonly CompiledRouteIR[];
  readonly fallbackStages: readonly StageIR[];
  readonly hasTelemetry: boolean;
  readonly isProduction: boolean;
  readonly strict: boolean;
  readonly caseSensitive: boolean;
}

export interface CompiledRouteMatch {
  readonly route: CompiledRouteIR;
  readonly params: Record<string, string>;
}

export interface AllowedMethodsResult {
  readonly allowed: readonly HttpMethod[];
  readonly allowHeader: string;
  readonly acceptQuery?: readonly string[];
}

export interface CompiledSlot {
  readonly route: CompiledRouteIR;
  readonly exec: (ctx: Context) => Promise<void>;
  readonly directHandlerOnly?: boolean;
}

export interface CompiledMatcher {
  readonly hasUnsafeStaticKey?: boolean;
  match(method: HttpMethod, path: string): CompiledRouteMatch | null;
  matchRouteId?(method: HttpMethod, cleanPath: string, ctx: Context, skipCleanStatic?: boolean): number;
  publishCanonicalPath?(ctx: Context): boolean;
  forEachStaticKey?(cb: (method: HttpMethod, key: string, routeId: number) => void): void;
  findAllowed(path: string): AllowedMethodsResult;
}

export interface DirectStaticGetTable {
  readonly maxLen: number;
  readonly lenMask: number;
  readonly handlers: ReadonlyMap<string, RouteHandler>;
}

export interface CompiledApp {
  readonly ir: CompiledAppIR;
  readonly matcher: CompiledMatcher | null;
  readonly syncDispatchSafe: boolean;
  readonly hasGlobalFallback: boolean;
  readonly hasTelemetry: boolean;
  readonly slotsById?: readonly (CompiledSlot | undefined)[];
  readonly directStaticGet?: DirectStaticGetTable;
  readonly diagnostics?: readonly IrDiagnostic[];
  readonly dispatch?: (ctx: Context) => Promise<void>;
  execute(ctx: Context): Promise<void>;
  executeRoute(route: CompiledRouteIR, ctx: Context): Promise<void>;
  executeFallback(ctx: Context): Promise<void>;
  handleError(error: unknown, ctx: Context): Promise<void>;
  finalizeTelemetry?(ctx: Context, statusCode: number, error?: unknown): void;
}

export interface GlobalStackStages {
  readonly guardPreStages: readonly (readonly StageIR[])[];
  readonly rootPreStages: readonly StageIR[];
  readonly postStages: readonly StageIR[];
  readonly fallbackStages: readonly StageIR[];
}

export interface TelemetryEnvelopeHooks {
  readonly runInContext?: (token: unknown, run: () => unknown) => unknown;
  readonly isSampled?: (token: unknown) => boolean;
}

export interface TelemetryIRPassResult {
  readonly ir: CompiledAppIR;
  readonly routeCount: number;
  readonly tracedRouteCount: number;
  readonly stackStages?: GlobalStackStages;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
}

export interface IrPassContext {
  readonly app: unknown;
  readonly stackStages: GlobalStackStages;
}

export interface IrDiagnostic {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly route?: string;
  readonly stage?: string;
  readonly fix?: string;
}

export interface IrPassResult {
  readonly ir: CompiledAppIR;
  readonly stackStages?: GlobalStackStages;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
  readonly diagnostics?: readonly IrDiagnostic[];
}

export interface IrPassAnalysisResult {
  readonly diagnostics?: readonly IrDiagnostic[];
}

export const CURRENT_IR_SCHEMA_VERSION = 2 as const;
export const IR_COMPILER_VERSION = 2 as const;

export interface TransformIrPass {
  readonly name: string;
  readonly order: number;
  readonly phase?: 'transform';
  apply(ir: CompiledAppIR, context: IrPassContext): IrPassResult;
}

export interface AnalyzeIrPass {
  readonly name: string;
  readonly order: number;
  readonly phase: 'analyze';
  apply(ir: CompiledAppIR, context: IrPassContext): IrPassAnalysisResult;
}

export type IrPass = TransformIrPass | AnalyzeIrPass;

export interface AppIntrospection {
  readonly router?: import('./router').Router;
  readonly container?: unknown;
  readonly isProduction: boolean;
  readonly ready: boolean;
  readonly hasErrorHandler: boolean;
  readonly telemetryAttached: boolean;
  readonly extensionNames: readonly string[];
  readonly decorations: ReadonlySet<string>;
}
