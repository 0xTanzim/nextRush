/**
 * @nextrush/runtime - Shared waitUntil dispatch & tracked promise utilities
 *
 * @packageDocumentation
 */

export const EMPTY_WAIT_UNTIL_PROMISES: readonly Promise<unknown>[] = /*#__PURE__*/ Object.freeze([]);

type GlobalRequestContextStore = Record<
  symbol,
  { get?: () => { waitUntil?: (p: Promise<unknown>) => void } }
>;

export function resolveGlobalWaitUntilContext(): { waitUntil?: (p: Promise<unknown>) => void } | undefined {
  const g = globalThis as unknown as GlobalRequestContextStore;
  return (
    g[Symbol.for('@vercel/request-context')]?.get?.() ??
    g[Symbol.for('@next/request-context')]?.get?.()
  );
}

export function trackBackgroundPromise(
  list: Promise<unknown>[] | undefined,
  promise: Promise<unknown>,
  isProduction: boolean,
  label: string
): Promise<unknown>[] {
  promise.catch((err: unknown) => {
    if (!isProduction) console.error(`[nextrush/${label}] waitUntil rejection:`, err);
  });
  const target = list ?? [];
  target.push(promise);
  return target;
}

export async function drainTrackedPromises(
  list: readonly Promise<unknown>[] | undefined
): Promise<void> {
  if (list !== undefined && list.length > 0) {
    await Promise.allSettled(list);
  }
}
