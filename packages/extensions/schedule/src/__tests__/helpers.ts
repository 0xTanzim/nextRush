export const MIN = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export const ms = (iso: string): number => Date.parse(iso);
export const iso = (at: number): string => new Date(at).toISOString();

export function thrown(fn: () => unknown): { code?: string; status?: number; fix?: string; message?: string } {
  try {
    fn();
  } catch (err) {
    return err as Error;
  }
  return { code: 'DID_NOT_THROW' };
}

export async function rejection(p: Promise<unknown>): Promise<{ code?: string; cause?: unknown; details?: Record<string, unknown> }> {
  try {
    await p;
  } catch (err) {
    return err as Error;
  }
  return { code: 'DID_NOT_REJECT' };
}

export function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

export const noop = (): void => undefined;

export async function oracleId(job: string, tenantId: string | null, key: string | null, slot: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([job, tenantId, key, slot]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  return `nr_${job.slice(0, 44).replace(/[^A-Za-z0-9_-]/g, '-')}_${hex}`;
}
