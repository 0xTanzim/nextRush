import os from 'node:os';

const cpuThreads = Math.max(2, Math.min(os.cpus().length, 16));
const PUBLISHABLE_DURATION = '30s';
const PUBLISHABLE_WARMUP = '15s';
const PUBLISHABLE_SCENARIO_WARMUP = '2s';
const PUBLISHABLE_RUNS = 9;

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
    duration: PUBLISHABLE_DURATION,
    connections: [1, 64, 256],
    threads: Math.min(cpuThreads, 4),
    runs: PUBLISHABLE_RUNS,
    warmupDuration: PUBLISHABLE_WARMUP,
    scenarioWarmupDuration: PUBLISHABLE_SCENARIO_WARMUP,
    cooldownMs: 1000,
    pauseBetweenTestsMs: 250,
    comparison: true,
    publishable: true,
    description: `Standard publishable benchmark (${PUBLISHABLE_RUNS} runs, 3 concurrency levels, ${PUBLISHABLE_DURATION}/cell)`,
  },

  full: {
    duration: PUBLISHABLE_DURATION,
    connections: [1, 64, 256, 512],
    threads: cpuThreads,
    runs: PUBLISHABLE_RUNS,
    warmupDuration: PUBLISHABLE_WARMUP,
    scenarioWarmupDuration: PUBLISHABLE_SCENARIO_WARMUP,
    cooldownMs: 1500,
    pauseBetweenTestsMs: 500,
    comparison: true,
    publishable: true,
    description: `Full release benchmark (${PUBLISHABLE_RUNS} runs, 4 concurrency levels, ${PUBLISHABLE_DURATION}/cell)`,
  },

  modern: {
    duration: PUBLISHABLE_DURATION,
    connections: [64, 256],
    threads: Math.min(cpuThreads, 4),
    runs: PUBLISHABLE_RUNS,
    warmupDuration: PUBLISHABLE_WARMUP,
    scenarioWarmupDuration: PUBLISHABLE_SCENARIO_WARMUP,
    cooldownMs: 500,
    pauseBetweenTestsMs: 200,
    comparison: true,
    publishable: true,
    description: `Modern publishable benchmark (${PUBLISHABLE_RUNS} runs, 64+256 connections, ${PUBLISHABLE_DURATION}/cell)`,
  },

  release: {
    duration: PUBLISHABLE_DURATION,
    connections: [64, 256],
    threads: Math.min(cpuThreads, 4),
    runs: 8,
    warmupDuration: PUBLISHABLE_WARMUP,
    scenarioWarmupDuration: PUBLISHABLE_SCENARIO_WARMUP,
    cooldownMs: 500,
    pauseBetweenTestsMs: 200,
    comparison: true,
    publishable: true,
    description: `Release publishable benchmark (8 balanced runs, 64+256 connections, ${PUBLISHABLE_DURATION}/cell)`,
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

export const PUBLISHABLE_PROFILE_NAMES = Object.freeze(
  Object.entries(PROFILES)
    .filter(([, profile]) => profile.publishable === true)
    .map(([name]) => name)
);

export const DEFAULT_PROFILE = 'quick';
