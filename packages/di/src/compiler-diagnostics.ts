import { formatToken } from './errors.js';
import type { ProviderRecord } from './graph-analyzer.js';
import { isOnInit, isOnShutdown } from './lifecycle.js';
import { isDelayedToken, unwrapDelayedToken } from './metadata.js';
import { isTokenPotentiallyDisposable } from './thunk-compiler.js';
import type {
  ContainerInspection,
  InjectionDescriptor,
  ProviderInspection,
  Scope,
  Token,
} from './types.js';

export function buildContainerInspection(
  topoOrder: readonly Token[],
  records: ReadonlyMap<Token, ProviderRecord>,
  effectiveScopes: ReadonlyMap<Token, Scope>,
  depsByToken: ReadonlyMap<Token, readonly InjectionDescriptor[]>,
  usesRequestScope: ReadonlyMap<Token, boolean>,
  singletons: ReadonlyMap<Token, unknown>,
  requestSlotCount: number,
  hasLifecycleHooks: boolean,
  hasRequestDisposers: boolean,
  lazySingletons?: ReadonlySet<Token>,
): ContainerInspection {
  const providers: ProviderInspection[] = [];
  for (const token of topoOrder) {
    const record = records.get(token);
    if (!record) continue;
    const declaredScope = record.declaredScope;
    const effectiveScope = effectiveScopes.get(token) ?? declaredScope;
    const isLazy = lazySingletons?.has(token) === true;
    const bubbled = declaredScope === 'singleton' && effectiveScope === 'request';
    const deps = depsByToken.get(token) ?? [];
    const depLabels: string[] = [];
    let bubbledFrom: string | undefined;
    for (const dep of deps) {
      const raw = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
      depLabels.push(formatToken(raw));
      if (bubbled && bubbledFrom === undefined && usesRequestScope.get(raw)) {
        bubbledFrom = formatToken(raw);
      }
    }
    const singletonInst = singletons.get(token);
    const proto: unknown = 'useClass' in record.provider ? record.provider.useClass.prototype : undefined;
    const hasInit = singletonInst !== undefined && isOnInit(singletonInst);
    const hasShutdown =
      singletonInst !== undefined ? isOnShutdown(singletonInst) : isLazy && isOnShutdown(proto);
    const hasRequestEnd = isTokenPotentiallyDisposable(record);
    providers.push(
      Object.freeze({
        token: formatToken(token),
        declaredScope,
        effectiveScope,
        ...(isLazy ? { lazy: true } : {}),
        bubbled,
        ...(bubbledFrom !== undefined ? { bubbledFrom } : {}),
        dependencies: Object.freeze(depLabels),
        hasInit,
        hasShutdown,
        hasRequestEnd,
      }),
    );
  }
  return Object.freeze({
    requestSlotCount,
    hasLifecycleHooks,
    hasRequestDisposers,
    providers: Object.freeze(providers),
  });
}
