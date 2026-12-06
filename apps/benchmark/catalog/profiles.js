import os from 'node:os';

const cpuThreads = Math.max(2, Math.min(os.cpus().length, 16));

export const PROFILES = {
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
