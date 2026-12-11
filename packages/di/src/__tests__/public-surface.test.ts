import { describe, expect, it } from 'vitest';
import * as diApi from '../index';
import * as diAxApi from '../ax';

describe('Public API surface (@nextrush/di)', () => {
  it('keeps the core DI surface and @nextrush/di/ax subpath exports intact', () => {
    expect(Object.keys(diApi)).toEqual(
      expect.arrayContaining([
        'container',
        'createContainer',
        'Service',
        'Repository',
        'DIError',
        'DependencyResolutionError',
        'CircularDependencyError',
        'InvalidProviderError',
        'ModuleVisibilityError',
        'MissingDependencyMetadataError',
        'TeardownTimeoutError',
        'formatToken',
        'CONTAINER',
      ])
    );

    expect(Object.keys(diAxApi).sort()).toEqual([
      'doctorContainer',
      'inspectContainer',
    ]);
  });
});
