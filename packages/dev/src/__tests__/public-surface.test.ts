import { describe, expect, expectTypeOf, it } from 'vitest';
import * as devApi from '../index';
import { GENERATOR_TYPES } from '../index';
import type { AxCaptureFn, BuildOptions, DevOptions, GeneratorType, NextRushConfig, Runtime, RuntimeInfo } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(devApi).sort();

    const expectedRuntime = [
      'cli',
      'build',
      'buildCli',
      'buildHelp',
      'dev',
      'devCli',
      'devHelp',
      'detectRuntime',
      'getRuntimeExecutable',
      'getRuntimeInfo',
      'isBun',
      'isDeno',
      'isNode',
      'findEntry',
      'getDefaultWatchPaths',
      'loadConfig',
      'GENERATOR_TYPES',
      'generate',
      'generateAdapter',
      'generateCli',
      'generateHelp',
      'detectTopLevelAwait',
      'formatTopLevelAwaitWarning',
      'getActiveAxCapture',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(typeof GENERATOR_TYPES === 'object' || Array.isArray(GENERATOR_TYPES)).toBe(true);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [AxCaptureFn, BuildOptions, DevOptions, Runtime, RuntimeInfo, NextRushConfig, GeneratorType];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
