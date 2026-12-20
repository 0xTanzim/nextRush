export function describeErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (typeof err === 'number' || typeof err === 'boolean' || typeof err === 'bigint') return String(err);
  return 'Non-Error value thrown';
}

export function sleepMs(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    if (signal.aborted) {
      clearTimeout(timer);
      resolve();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function isEphemeralRuntime(): boolean {
  const g = globalThis as unknown as {
    readonly EdgeRuntime?: unknown;
    readonly WebSocketPair?: unknown;
    readonly navigator?: { readonly userAgent?: string };
    readonly process?: {
      readonly env?: Readonly<Record<string, string | undefined>>;
      readonly versions?: { readonly bun?: string };
    };
    readonly Deno?: { readonly env?: { readonly get?: (key: string) => string | undefined } };
  };
  if (g.EdgeRuntime !== undefined || (g.WebSocketPair !== undefined && g.process?.versions?.bun === undefined)) {
    return true;
  }
  if (typeof g.navigator?.userAgent === 'string' && g.navigator.userAgent.includes('Cloudflare-Workers')) {
    return true;
  }
  const env = g.process?.env;
  if (env !== undefined && (env.AWS_LAMBDA_FUNCTION_NAME !== undefined || env.VERCEL_REGION !== undefined)) {
    return true;
  }
  try {
    if (g.Deno?.env?.get?.('DENO_DEPLOYMENT_ID')) return true;
  } catch {
    void 0;
  }
  return false;
}
