import type { INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type {
  CompiledApp,
  CompiledRouteIR,
  Context,
  RouteAuthPolicy,
  RouteEntry,
  Router,
  StandardSchemaV1,
} from '@nextrush/types';

/** Converts a Standard Schema to a JSON Schema object. May return a Promise. */
export type SchemaConverter = (schema: StandardSchemaV1) => unknown;

export interface OpenApiInfo {
  title?: string;
  version?: string;
  summary?: string;
  description?: string;
  termsOfService?: string;
  contact?: {
    name?: string;
    url?: string;
    email?: string;
  };
  license?: {
    name: string;
    identifier?: string;
    url?: string;
  };
}

export interface OpenApiServer {
  url: string;
  description?: string;
  variables?: Readonly<
    Record<string, { enum?: readonly string[]; default: string; description?: string }>
  >;
}

export interface OpenApiTag {
  name: string;
  description?: string;
  externalDocs?: { url: string; description?: string };
}

export interface OpenApiSecurityScheme {
  type: 'apiKey' | 'http' | 'oauth2' | 'openIdConnect' | 'mutualTLS';
  description?: string;
  name?: string;
  in?: 'query' | 'header' | 'cookie';
  scheme?: string;
  bearerFormat?: string;
  openIdConnectUrl?: string;
  flows?: Readonly<Record<string, unknown>>;
}

export interface OpenApiAppInspectionMount {
  readonly prefix: string;
  readonly baked?: boolean;
  readonly router?: Pick<Router, 'compileRoutes'>;
}

export interface OpenApiAppSource {
  compile(): Pick<CompiledApp, 'ir'>;
  [INSPECT_PROVIDER]?(): {
    readonly mounts?: readonly OpenApiAppInspectionMount[];
  };
}

export interface OpenApiMountableApp extends OpenApiAppSource {
  get(path: string, ...entries: RouteEntry[]): unknown;
}

export type OpenApiDocsUiPreset =
  | 'swagger'
  | 'scalar'
  | 'none'
  | { readonly html: (specUrl: string, ctx?: Context) => string };

export interface OpenApiGeneratorOptions {
  /** Document info block. Defaults: title 'API', version '1.0.0'. */
  info?: OpenApiInfo;
  /** Path prefixes to exclude from the spec (e.g. `/internal`). Prefix match. */
  exclude?: readonly string[];
  /** Override schema→JSON-Schema conversion. Default: native Standard Schema jsonSchema or vendor-dispatch. */
  toJsonSchema?: SchemaConverter;
  /** OpenAPI specification version. Auto-upgrades to '3.2.0' when any QUERY route is documented. */
  openapiVersion?: '3.1.0' | '3.2.0';
  /** Target servers array emitted at top level. */
  servers?: readonly OpenApiServer[];
  /** Top-level tag descriptions. */
  tags?: readonly OpenApiTag[];
  /** Top-level external documentation object. */
  externalDocs?: { url: string; description?: string };
  /** Reusable `components.securitySchemes`. */
  securitySchemes?: Readonly<Record<string, OpenApiSecurityScheme>>;
  /** Global security requirements applied to all operations unless overridden. */
  security?: readonly Readonly<Record<string, readonly string[]>>[];
  /** Emit canonical NextRushErrorEnvelope schema and standard error response contracts (400/401/403/415/500). */
  defaultErrorResponses?: boolean;
  /** Diagnostic callback invoked when schema conversion throws instead of silently returning `{}`. */
  onSchemaError?: (err: unknown, context: { route: string; target: string }) => void;
}

export interface OpenApiMiddlewareOptions extends OpenApiGeneratorOptions {
  /** Path serving the JSON spec. Default `/openapi.json`. */
  path?: string;
  /** Path serving the docs UI, or `false` to disable. Default `/docs`. */
  docs?: string | false;
  /** Whether the spec is served at all. Default `true`. */
  enabled?: boolean;
  /** Docs UI preset or custom HTML renderer. Default `'swagger'`. */
  ui?: OpenApiDocsUiPreset;
  /** Optional base URL for self-hosted Swagger/Scalar assets (disables external CDN links). */
  assetsBaseUrl?: string;
  /** Optional CSP nonce resolver for inline scripts/styles (defaults to reading `ctx.state.cspNonce`). */
  getNonce?: (ctx: Context) => string | undefined;
}

export type OpenApiOptions = OpenApiMiddlewareOptions &
  (
    | {
        /** The router whose routes to document. */
        router: Pick<Router, 'compileRoutes'>;
        app?: never;
      }
    | {
        /** The NextRush application to document (covers both baked and unbaked mounts). */
        app: OpenApiAppSource;
        router?: never;
      }
  );

export type OpenApiMountOptions = OpenApiMiddlewareOptions & {
  router?: Pick<Router, 'compileRoutes'>;
  app?: OpenApiAppSource;
  /** Explicit authPolicy metadata attached to mounted spec/docs routes. Default `'public'`. */
  authPolicy?: RouteAuthPolicy;
};

export type OpenApiRouteList = readonly CompiledRouteIR[];

/** A JSON-serializable OpenAPI 3.1 / 3.2 document (kept loose — renderers/clients validate). */
export type OpenApiDocument = Record<string, unknown>;
