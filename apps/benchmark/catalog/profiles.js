/** Benchmark profiles — determines duration, concurrency levels, and run count */

import os from 'node:os';

const cpuThreads = Math.max(2, Math.min(os.cpus().length, 16));

export const PROFILES = {
  /**
   * Fast feedback during development. Single run, low + high concurrency.
   * NOT publishable — a single run has no variance and must never back a
   * published number (audit FAIR-02).
   *
   * 128 was added alongside 64 (router-highload-matcher-optimize, D1) so a
   * single quick run shows BOTH regimes: c64 is I/O-bound on this hardware
   * (server has spare CPU, so CPU-side routing costs can't move RPS — see
   * report/route-params-profile.md D3, 23.95% idle at c64), while c128 is
   * intended to approach CPU saturation, making routing CPU cost observable
   * without needing the pinned, 30-minute `full` profile for dev iteration.
   * Each c128 result MUST be accompanied by a saturation check (a quick
   * --cpu-prof confirming the server's idle share is near zero) before it is
   * used to judge a routing optimization — an unsaturated c128 run is exactly
   * as inconclusive as c64 was.
   */
  quick: {
    duration: '10s',
    connections: [64, 128],
    threads: Math.min(cpuThreads, 4),
    runs: 1,
    warmupDuration: '5s',
    scenarioWarmupDuration: '2s',
    cooldownMs: 2000,
    pauseBetweenTestsMs: 1000,
    publishable: false,
    description: 'Quick dev iteration (single run, 64+128 connections) — NOT publishable',
  },

  /** Regular CI testing. Multiple concurrency levels, 3 runs for statistics. */
  standard: {
    duration: '10s',
    connections: [1, 64, 256],
    threads: Math.min(cpuThreads, 4),
    runs: 3,
    warmupDuration: '3s',
    scenarioWarmupDuration: '1s',
    cooldownMs: 1000,
    pauseBetweenTestsMs: 250,
    comparison: true,
    publishable: true,
    description: 'Standard CI benchmark (3 runs, 3 concurrency levels, 10s/cell)',
  },

  /** Release validation. Full concurrency sweep, 5 runs for high confidence. */
  full: {
    duration: '15s',
    connections: [1, 64, 256, 512],
    threads: cpuThreads,
    runs: 5,
    warmupDuration: '5s',
    scenarioWarmupDuration: '2s',
    cooldownMs: 1500,
    pauseBetweenTestsMs: 500,
    comparison: true,
    publishable: true,
    description: 'Full release benchmark (5 runs, 4 concurrency levels, 15s/cell)',
  },

  /** Modern fast publishable benchmark: rotated 3-run sweep at active concurrency levels. */
  modern: {
    duration: '10s',
    connections: [64, 256],
    threads: Math.min(cpuThreads, 4),
    runs: 3,
    warmupDuration: '3s',
    scenarioWarmupDuration: '1s',
    cooldownMs: 500,
    pauseBetweenTestsMs: 200,
    comparison: true,
    publishable: true,
    description: 'Modern fast publishable benchmark (3 runs, 64+256 connections, 10s/cell)',
  },

  /** Breaking-point analysis. High concurrency, stress patterns. */
  stress: {
    duration: '20s',
    connections: [256, 512, 1024],
    threads: cpuThreads,
    runs: 3,
    warmupDuration: '5s',
    scenarioWarmupDuration: '2s',
    cooldownMs: 1500,
    pauseBetweenTestsMs: 500,
    comparison: true,
    publishable: false,
    description: 'Stress test (3 runs, high concurrency, 20s/cell) — NOT publishable',
  },

  /**
   * Time-bounded harness-fix verification for a dev/agentic session. Satisfies the
   * same run-count and concurrency-level floors `derivePublishable` checks (so
   * rotation and multi-run logic are actually exercised, unlike `quick`'s single
   * run), but completes in minutes rather than `full`'s multi-hour sweep.
   *
   * Marked unconditionally non-publishable — this profile verifies harness
   * BEHAVIOR (does a gate reject what it should reject), not framework
   * performance, so its numbers must never be mistaken for a release figure
   * regardless of whether they'd otherwise satisfy `derivePublishable`'s
   * criteria.
   */
  verify: {
    duration: '10s',
    connections: [64, 256],
    threads: Math.min(cpuThreads, 4),
    runs: 3,
    warmupDuration: '5s',
    scenarioWarmupDuration: '2s',
    cooldownMs: 2000,
    pauseBetweenTestsMs: 1000,
    publishable: false,
    description:
      'Time-bounded harness-fix verification (3 rotated runs, 2 concurrency levels, ~10s/cell) — ' +
      'for validating harness behavior, never for publishing framework performance numbers',
  },
};

export const DEFAULT_PROFILE = 'quick';
