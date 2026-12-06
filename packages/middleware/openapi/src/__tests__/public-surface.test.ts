import { describe, expect, expectTypeOf, it } from 'vitest';
import * as openapiApi from '../index';
import type { OpenApiDocument, OpenApiInfo, OpenApiOptions, SchemaConverter } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(openapiApi).sort();

    const expectedRuntime = ['openapi', 'generateDocument', 'toOpenApiPath', 'extractPathParams'].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [OpenApiDocument, OpenApiInfo, OpenApiOptions, SchemaConverter];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
