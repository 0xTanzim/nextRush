export const METHODS_WITHOUT_BODY: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'OPTIONS',
  'TRACE',
]);

export const DEFAULT_TIMEOUT_MS = 30_000;

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

export const DEFAULT_KEEP_ALIVE_TIMEOUT_MS = 5_000;
