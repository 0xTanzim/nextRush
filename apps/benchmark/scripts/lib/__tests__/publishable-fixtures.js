/** Shared fixtures for the publishable-gate tests. Not a test file: the runner globs `*.test.js` only. */

export const COMPLIANT_EVIDENCE = Object.freeze({
  profile: 'full',
  profilePublishable: true,
  tool: 'wrk',
  hostLoadAvgAtStart: 0.2,
  parity: Object.freeze({ validated: true, passed: true, failures: Object.freeze([]) }),
  buildFreshness: Object.freeze({ checked: true, packageCount: 10, staleCount: 0, stale: Object.freeze([]) }),
});

/** A configuration that satisfies every publishability criterion; override one field to break one rule. */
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

export function resultsWithTimeouts(timeoutCount = 0) {
  return {
    'raw-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: {
            64: { runs: [{ errors: { timeout: timeoutCount } }] },
          },
        },
      },
    },
  };
}

export function multiFrameworkResults(timeoutCount = 0) {
  const cell = { concurrencyResults: { 64: { runs: [{ errors: { timeout: timeoutCount } }] } } };
  return {
    'raw-node': { scenarios: { 'hello-world': cell } },
    'nextrush-v4': { scenarios: { 'hello-world': cell } },
  };
}
