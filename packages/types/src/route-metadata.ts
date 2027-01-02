import type { Middleware } from './context';
import type { StandardSchemaV1 } from './standard-schema';

export declare const ROUTE_METADATA: unique symbol;

export type MetadataContribution = Partial<RouteMetadata>;

export interface RouteMetaMarker {
  readonly [ROUTE_METADATA]: MetadataContribution;
}

export type RouteEntry = Middleware | RouteMetaMarker;

export type RouteAuthPolicy = 'public' | 'optional' | 'authenticated' | 'authorized' | 'webhook-hmac';

export interface RouteMetadata {
  readonly request?: {
    readonly body?: StandardSchemaV1;
    readonly query?: StandardSchemaV1;
    readonly params?: StandardSchemaV1;
    readonly headers?: StandardSchemaV1;
  };
  readonly responses?: Readonly<Record<number, StandardSchemaV1>>;
  readonly responseDescriptions?: Readonly<Record<number, string>>;
  readonly responseHeaders?: Readonly<
    Record<number, Readonly<Record<string, { readonly description?: string; readonly schema?: StandardSchemaV1 }>>>
  >;
  readonly statusCode?: number;
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly operationId?: string;
  readonly security?: readonly Readonly<Record<string, readonly string[]>>[];
  readonly requestMediaType?: string;
  readonly responseMediaType?: string;
  readonly deprecated?: boolean;
  readonly visibility?: 'public' | 'internal';
  readonly acceptQuery?: readonly string[];
  readonly trace?: false | string;
  readonly authPolicy?: RouteAuthPolicy;
}
