import { METRIC_STATUS, createMetricEnvelope } from '../../src/core/metric-status.js';

export const MITATA_DIAGNOSTIC_LIMITATIONS = Object.freeze([
  'microbenchmark_not_wire_verdict',
  'in_process_no_socket_or_http_framing',
]);

export function formatMitataEnvelope({
  name,
  medianNs,
  p99Ns = null,
  minNs = null,
  maxNs = null,
  runtime = 'node',
  runtimeVersion = process.version,
} = {}) {
  const valid = typeof medianNs === 'number' && Number.isFinite(medianNs) && medianNs >= 0;
  const envelope = createMetricEnvelope({
    name: `mitata.${name}`,
    status: valid ? METRIC_STATUS.MEASURED : METRIC_STATUS.FAILED,
    value: valid ? Math.round(medianNs * 100) / 100 : null,
    unit: 'ns',
    source: 'mitata',
    scope: 'in_process_microbenchmark',
    aggregation: 'median',
    runtime,
    runtimeVersion,
    limitations: MITATA_DIAGNOSTIC_LIMITATIONS,
    error: valid ? null : 'missing_or_non_finite_median_ns',
  });
  return {
    evidenceTier: 'DIAGNOSTIC_ONLY',
    envelope,
    p99Ns: typeof p99Ns === 'number' && Number.isFinite(p99Ns) ? Math.round(p99Ns * 100) / 100 : null,
    minNs: typeof minNs === 'number' && Number.isFinite(minNs) ? Math.round(minNs * 100) / 100 : null,
    maxNs: typeof maxNs === 'number' && Number.isFinite(maxNs) ? Math.round(maxNs * 100) / 100 : null,
  };
}
