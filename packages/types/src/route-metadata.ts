import type { Middleware } from './context';
import type { HttpMethod } from './http';
import type { StandardSchemaV1 } from './standard-schema';

// Symbol.for so identity holds across duplicate package instances.
export const ROUTE_METADATA: unique symbol = Symbol.for('nextrush.route.metadata');

export type MetadataContribution = Partial<RouteMetadata>;

export interface RouteMetaMarker {
  readonly [ROUTE_METADATA]: MetadataContribution;
}

export type RouteEntry = Middleware | RouteMetaMarker;

export interface RouteMetadata {
  readonly request?: {
    readonly body?: StandardSchemaV1;
    readonly query?: StandardSchemaV1;
    readonly params?: StandardSchemaV1;
    readonly headers?: StandardSchemaV1;
  };
  readonly responses?: Readonly<Record<number, StandardSchemaV1>>;
  readonly responseDescriptions?: Readonly<Record<number, string>>;
  readonly statusCode?: number;
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly deprecated?: boolean;
  readonly visibility?: 'public' | 'internal';
  readonly acceptQuery?: readonly string[];
  readonly trace?: false | string;
}

export interface RouteDefinition {
  /** Canonical route key: `${METHOD} ${pathPattern}`. */
  readonly key: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly metadata?: RouteMetadata;
  /** `true` for `router.all()` / `@All()` routes; `undefined` for single-method routes. */
  readonly isAnyMethod?: boolean;
}
