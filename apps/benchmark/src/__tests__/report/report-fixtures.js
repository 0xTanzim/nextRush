function cell(rps) {
  return {
    runs: [{ errors: {} }],
    validRuns: 3,
    stats: { mean: rps, stddev: 10, min: rps, max: rps, cv: 1, values: [rps * 0.99, rps, rps * 1.01] },
    latency: { p50: '1.00ms', p99: '2.00ms' },
    invalid: false,
    summary: { rpsMean: rps, rpsStddev: 10, cv: 1 },
  };
}

export function composedReport() {
  const scenarios = (low, high) => ({
    'hello-world': {
      scenario: 'Hello World',
      scenarioId: 'hello-world',
      concurrencyResults: { 1: cell(low), 64: cell(high) },
    },
    'middleware-stack': {
      scenario: 'Middleware Stack',
      scenarioId: 'middleware-stack',
      concurrencyResults: { 1: cell(low / 2), 64: cell(high / 2) },
    },
  });

  return {
    runId: 'compose-run',
    timestamp: '2026-01-01T00:00:00.000Z',
    profile: 'standard',
    publishable: true,
    tool: 'wrk',
    system: { cpuModel: 'Test CPU', nodeVersion: 'v26.0.0' },
    configuration: {
      duration: '30s',
      connections: [1, 64],
      runs: 3,
      threads: 4,
      scenarios: ['hello-world', 'middleware-stack'],
      positionControl: 'rotated',
    },
    results: {
      'raw-node': {
        framework: 'Raw Node.js',
        frameworkId: 'raw-node',
        scenarios: scenarios(1000, 9000),
        memory: { rssPeak: '50 MB', rssAvg: '40 MB', samples: 30 },
        cpu: { cpuAvgPct: 80, cpuMaxPct: 95, samples: 30 },
        sampleCoverage: { samples: 30, spanMs: 15000, expectedSamples: 31, coveragePct: 96.8, starved: false },
        gc: { count: 5, totalPauseMs: '1.00', maxPauseMs: '0.50' },
      },
      'nextrush-node': {
        framework: 'NextRush v4',
        frameworkId: 'nextrush-node',
        scenarios: scenarios(1200, 8000),
      },
    },
  };
}
