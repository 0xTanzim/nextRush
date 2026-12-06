import { describe, expect, expectTypeOf, it } from 'vitest';
import * as validationApi from '../index';
import type { ValidatedAccessor, ValidatedInput, ValidateOptions, ValidationIssue } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(validationApi).sort();

    const expectedRuntime = ['validate', 'validated', 'createValidate', 'ValidationError'].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [ValidationIssue, ValidateOptions, ValidatedInput, ValidatedAccessor];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
