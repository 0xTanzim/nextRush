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

export function getObserveHandle(app?: {
  readonly capabilities?: {
    // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
    get<T>(key: symbol | string): T | undefined;
  };
}): ObserveTraceHandle | undefined {
  if (app?.capabilities === undefined) return undefined;
  try {
    const handle = app.capabilities.get(OBSERVE_HANDLE_KEY);
    if (typeof handle === 'object' && handle !== null && typeof (handle as ObserveTraceHandle).trace === 'function') {
      return handle;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
