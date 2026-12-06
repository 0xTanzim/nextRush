import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, expectTypeOf, it } from 'vitest';

import * as profilerApi from '../index';
import type {
  BunJscDriverDeps,
  BunJscHeapStatsRaw,
  BunJscModuleLike,
  CheckFn,
  CpuProfile,
  CpuProfileNode,
  DenoGlobalLike,
  DenoV8DriverDeps,
  EventLoopDelaySnapshot,
  HeapDiffEntry,
  HeapDiffReport,
  HeapSlopeReport,
  HeapSnapshotObjectCount,
  HeapStatsSnapshot,
  MemoryDiagnosis,
  MemorySample,
  NodeEldHistogramLike,
  NodeInspectorSessionLike,
  NodeV8DriverDeps,
  ProfileCallFrame,
  ProfileCaptureOptions,
  ProfileCaptureResult,
  ProfileHotFrame,
  ProfileSummary,
  ProfilerDriver,
  ProfilerDriverId,
  ProfilerErrorCode,
  ProfilerFormat,
  ProfilerHandlerOptions,
  ProfilerInstance,
  ProfilerOptions,
  RegistryOptions,
  SmapsRollup,
  SummarizeProfileMeta,
  SupportedProfileResult,
  UnsupportedProfileResult,
  WatchdogInstance,
  WatchdogOptions,
} from '../index';

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(here, '..');

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === '__tests__' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(profilerApi).sort();

    const expectedRuntime = [
      'ProfilerConfigError',
      'analyzeHeapDiff',
      'createBunJscDriver',
      'createDenoV8Driver',
      'createEdgeStubDriver',
      'createNodeV8Driver',
      'createProfileHandler',
      'createProfiler',
      'createWatchdog',
      'formatCpuProfileJson',
      'formatProfileMarkdown',
      'parseSmapsRollup',
      'selectProfilerDriver',
      'summarizeCpuProfile',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });

  it('has zero static node:/bun:/deno: imports so module graph loads cleanly on any runtime', () => {
    const files = collectSourceFiles(srcRoot);
    const staticBuiltinImport = /^\s*import\s+.*?\bfrom\s+['"](?:node:|bun:|deno:)/m;
    const violations: string[] = [];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      if (staticBuiltinImport.test(content)) {
        violations.push(file);
      }
    }

    expect(violations).toEqual([]);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      BunJscDriverDeps,
      BunJscHeapStatsRaw,
      BunJscModuleLike,
      CheckFn,
      CpuProfile,
      CpuProfileNode,
      DenoGlobalLike,
      DenoV8DriverDeps,
      EventLoopDelaySnapshot,
      HeapDiffEntry,
      HeapDiffReport,
      HeapSlopeReport,
      HeapSnapshotObjectCount,
      HeapStatsSnapshot,
      MemoryDiagnosis,
      MemorySample,
      NodeEldHistogramLike,
      NodeInspectorSessionLike,
      NodeV8DriverDeps,
      ProfileCallFrame,
      ProfileCaptureOptions,
      ProfileCaptureResult,
      ProfileHotFrame,
      ProfileSummary,
      ProfilerDriver,
      ProfilerDriverId,
      ProfilerErrorCode,
      ProfilerFormat,
      ProfilerHandlerOptions,
      ProfilerInstance,
      ProfilerOptions,
      RegistryOptions,
      SmapsRollup,
      SummarizeProfileMeta,
      SupportedProfileResult,
      UnsupportedProfileResult,
      WatchdogInstance,
      WatchdogOptions,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
