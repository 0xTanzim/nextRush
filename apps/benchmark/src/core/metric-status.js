export const METRIC_ENVELOPE_SCHEMA_VERSION = 1;

export const METRIC_STATUS = Object.freeze({
  MEASURED: 'measured',
  UNSUPPORTED: 'unsupported',
  UNAVAILABLE: 'unavailable',
  FAILED: 'failed',
  INVALID: 'invalid',
  NOT_REQUESTED: 'not_requested',
});

const VALID_STATUSES = new Set(Object.values(METRIC_STATUS));

function isFiniteMetricValue(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  return value !== null && value !== undefined;
}

export function createMetricEnvelope({
  name,
  status,
  value = null,
  unit = null,
  source = null,
  scope = null,
  startedAt = null,
  endedAt = null,
  sampleIntervalMs = null,
  aggregation = null,
  runtime = null,
  runtimeVersion = null,
  limitations = [],
  error = null,
} = {}) {
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new TypeError('Metric name must be a non-empty string');
  }
  if (!VALID_STATUSES.has(status)) {
    throw new TypeError(`Invalid metric status: ${JSON.stringify(status)}`);
  }
  if (status === METRIC_STATUS.MEASURED) {
    if (!isFiniteMetricValue(value)) {
      throw new TypeError(`Measured metric requires a non-null finite value for "${name}"`);
    }
  } else if (value !== null) {
    throw new TypeError(`Metric "${name}" with status "${status}" must have null value, got ${JSON.stringify(value)}`);
  }

  return Object.freeze({
    schemaVersion: METRIC_ENVELOPE_SCHEMA_VERSION,
    name: name.trim(),
    status,
    value,
    unit,
    source,
    scope,
    startedAt,
    endedAt,
    sampleIntervalMs,
    aggregation,
    runtime,
    runtimeVersion,
    limitations: Object.freeze(Array.isArray(limitations) ? [...limitations] : []),
    error,
  });
}

export function isValidMetricEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object') return false;
  if (envelope.schemaVersion !== METRIC_ENVELOPE_SCHEMA_VERSION) return false;
  if (typeof envelope.name !== 'string' || envelope.name.trim().length === 0) return false;
  if (!VALID_STATUSES.has(envelope.status)) return false;
  if (envelope.status === METRIC_STATUS.MEASURED) return isFiniteMetricValue(envelope.value);
  return envelope.value === null;
}

export function assertMetricEnvelope(envelope) {
  if (!isValidMetricEnvelope(envelope)) {
    throw new TypeError(`Invalid metric envelope: ${JSON.stringify(envelope)}`);
  }
  return envelope;
}
