import { describe, expect, expectTypeOf, it } from 'vitest';
import * as testingApi from '../index';
import type { TestModuleConfig } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(testingApi).sort();

    const expectedRuntime = ['createTestModule', 'TestModuleBuilder', 'TestModuleRef', 'testRequest'].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [TestModuleConfig];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
