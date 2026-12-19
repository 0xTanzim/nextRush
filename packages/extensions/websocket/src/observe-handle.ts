import { OBSERVE_HANDLE_KEY } from '@nextrush/types/symbols';

interface ObserveTraceHandle {
  trace?: <R>(
    name: string,
    fn: (span: unknown) => R,
    options?: {
      kind?: 'INTERNAL' | 'SERVER' | 'CLIENT' | 'PRODUCER' | 'CONSUMER';
      attributes?: Record<string, string | number | boolean>;
    },
  ) => R;
}

export function getObserveHandle(): ObserveTraceHandle | undefined {
  try {
    const handle = (globalThis as unknown as Partial<Record<symbol, unknown>>)[OBSERVE_HANDLE_KEY];
    if (typeof handle === 'object' && handle !== null && typeof (handle as ObserveTraceHandle).trace === 'function') {
      return handle;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
