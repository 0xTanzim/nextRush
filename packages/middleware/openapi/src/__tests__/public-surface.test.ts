import { describe, expect, expectTypeOf, it } from 'vitest';
import * as openapiApi from '../index';
import type {
  OpenApiAppInspectionMount,
  OpenApiAppSource,
  OpenApiDocsUiPreset,
  OpenApiDocument,
  OpenApiGeneratorOptions,
  OpenApiInfo,
  OpenApiMiddlewareOptions,
  OpenApiMountOptions,
  OpenApiMountableApp,
  OpenApiOptions,
  OpenApiSecurityScheme,
  OpenApiServer,
  OpenApiTag,
  SchemaConverter,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(openapiApi).sort();

    const expectedRuntime = [
      'openapi',
      'mountOpenApi',
      'generateDocument',
      'toOpenApiPath',
      'extractPathParams',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      OpenApiAppInspectionMount,
      OpenApiAppSource,
      OpenApiDocsUiPreset,
      OpenApiDocument,
      OpenApiGeneratorOptions,
      OpenApiInfo,
      OpenApiMiddlewareOptions,
      OpenApiMountOptions,
      OpenApiMountableApp,
      OpenApiOptions,
      OpenApiSecurityScheme,
      OpenApiServer,
      OpenApiTag,
      SchemaConverter,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
