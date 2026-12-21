export const COMPLIANT_EVIDENCE = Object.freeze({
  profile: 'full',
  profilePublishable: true,
  tool: 'wrk',
  hostLoadAvgAtStart: 0.2,
  parity: Object.freeze({ validated: true, passed: true, failures: Object.freeze([]) }),
  buildFreshness: Object.freeze({ checked: true, packageCount: 10, staleCount: 0, stale: Object.freeze([]) }),
});

export function makePublishableConfig(overrides = {}) {
  return {
    runs: 3,
    connections: [64, 256],
    duration: '10s',
    ...COMPLIANT_EVIDENCE,
    parity: { ...COMPLIANT_EVIDENCE.parity },
    buildFreshness: { ...COMPLIANT_EVIDENCE.buildFreshness },
    ...overrides,
  };
}

export function resultsWithTimeouts(timeoutCount = 0, runCount = 3) {
  const runs = Array.from({ length: runCount }, (_, i) => ({
    rps: 10000,
    errors: { timeout: i === 0 ? timeoutCount : 0 },
  }));
  return {
    'raw-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: {
            64: { stats: { mean: 10000, stddev: 50, min: 9950, max: 10050, cv: 0.5 }, validRuns: runCount, runs },
          },
        },
      },
    },
  };
}

export function multiFrameworkResults(timeoutCount = 0, runCount = 4) {
  const makeCell = () => ({
    concurrencyResults: {
      64: {
        stats: { mean: 10000, stddev: 50, min: 9950, max: 10050, cv: 0.5 },
        validRuns: runCount,
        runs: Array.from({ length: runCount }, (_, i) => ({
          rps: 10000,
          errors: { timeout: i === 0 ? timeoutCount : 0 },
        })),
      },
    },
  });
  return {
    'raw-node': { scenarios: { 'hello-world': makeCell() } },
    'nextrush-v4': { scenarios: { 'hello-world': makeCell() } },
  };
}
