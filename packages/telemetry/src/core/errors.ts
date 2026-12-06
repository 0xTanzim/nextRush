export type TelemetryErrorCode =
  | 'TELEMETRY_ENDPOINT_UNPROTECTED'
  | 'TELEMETRY_UNSAFE_BAGGAGE'
  | 'TELEMETRY_CARDINALITY_SUSPECT_KEY'
  | 'TELEMETRY_INVALID_CONFIG'
  | 'TELEMETRY_ALREADY_SEALED';

export class TelemetryConfigError extends Error {
  readonly code: TelemetryErrorCode;
  readonly fix: string;

  constructor(code: TelemetryErrorCode, message: string, fix: string) {
    super(`${code}: ${message}\nFix: ${fix}`);
    this.name = 'TelemetryConfigError';
    this.code = code;
    this.fix = fix;
  }
}

export function isProductionEnvironment(explicitEnvironment?: string): boolean {
  if (explicitEnvironment !== undefined) {
    return explicitEnvironment === 'production';
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.NODE_ENV === 'production';
}
