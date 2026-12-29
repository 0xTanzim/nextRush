import { NextRushError, toError } from '@nextrush/errors';
import { isValidCidrOrIp } from '@nextrush/http-codec/net';
import type { Extension, Logger, ProxyTrust, TeardownContext } from '@nextrush/types';

const noop = (): void => undefined;

export const NOOP_LOGGER: Logger = {
  error: noop,
  warn: noop,
  info: noop,
  debug: noop,
};

export const FLAG_RUNNING = 1;
export const FLAG_READY = 2;
export const FLAG_ROUTER_MOUNTED = 4;
export const FLAG_DRAINING = 8;
export const FLAG_CLOSED = 16;
export const FLAGS_FROZEN = FLAG_RUNNING | FLAG_READY | FLAG_DRAINING | FLAG_CLOSED;

export function validateExtensionNeedsExist(
  extensions: readonly Extension<unknown>[],
  allNames: ReadonlySet<string>
): void {
  for (const extension of extensions) {
    if (!extension.needs) continue;
    for (const dep of extension.needs) {
      if (!allNames.has(dep)) {
        throw new NextRushError(
          `Extension "${extension.name}" needs "${dep}", but no extension named "${dep}" was ever registered.`,
          { code: 'EXTENSION_MISSING_DEPENDENCY' }
        );
      }
    }
  }
}

export function validateMaxBodySize(maxBodySize: number | undefined): number | undefined {
  if (maxBodySize === undefined) return undefined;
  if (!Number.isSafeInteger(maxBodySize) || maxBodySize <= 0) {
    throw new NextRushError(
      `createApp({ maxBodySize: ${String(maxBodySize)} }) is invalid: use a positive integer number of bytes`,
      { code: 'INVALID_MAX_BODY_SIZE' }
    );
  }
  return maxBodySize;
}

const PROXY_TRUST_HINT =
  'use proxy: false, a positive safe integer hop count, or a non-empty array of valid IP/CIDR entries';

export function validateProxyTrust(proxy: ProxyTrust): ProxyTrust {
  if (proxy === false) return false;
  if ((proxy as unknown) === true) {
    throw new NextRushError(
      "createApp({ proxy: true }) is invalid: use proxy: false, proxy: <hopCount>, or proxy: ['<cidr>', ...]",
      {
        code: 'INVALID_PROXY_TRUST',
      }
    );
  }
  if (typeof proxy === 'number') {
    if (!Number.isSafeInteger(proxy) || proxy < 1) {
      const message =
        proxy === 0
          ? 'createApp({ proxy: 0 }) trusts zero hops: use proxy: false or a positive hop count'
          : `createApp({ proxy: ${String(proxy)} }) is invalid: ${PROXY_TRUST_HINT}`;
      throw new NextRushError(message, { code: 'INVALID_PROXY_TRUST' });
    }
    return proxy;
  }
  if (Array.isArray(proxy)) {
    if (proxy.length === 0) {
      throw new NextRushError(`createApp({ proxy: [] }) is invalid: ${PROXY_TRUST_HINT}`, {
        code: 'INVALID_PROXY_TRUST',
      });
    }
    const snapshot: string[] = [];
    for (let i = 0; i < proxy.length; i++) {
      const entry = proxy[i];
      if (!isValidCidrOrIp(entry)) {
        throw new NextRushError(
          `createApp({ proxy[${String(i)}]: ${String(entry)} }) is invalid: every entry must be a valid IPv4/IPv6 address or CIDR range without zone suffix`,
          { code: 'INVALID_PROXY_TRUST' }
        );
      }
      snapshot.push(entry.trim());
    }
    return Object.freeze(snapshot) as string[];
  }
  throw new NextRushError(
    `createApp({ proxy: ${String(proxy)} }) is invalid: ${PROXY_TRUST_HINT}`,
    { code: 'INVALID_PROXY_TRUST' }
  );
}

export type TeardownRejectionPolicy = 'release-dependents' | 'block-dependents';

export interface CloseOptions {
  /**
   * Shared monotonic shutdown budget in milliseconds covering the entire
   * teardown dependency graph. Omitted means unbounded.
   */
  timeout?: number;
  /**
   * Controls whether a settled rejection releases its dependencies
   * (`'release-dependents'`, default) or keeps them blocked
   * (`'block-dependents'`). Timeouts always block dependent targets.
   */
  onUnitRejection?: TeardownRejectionPolicy;
}

export class TeardownTimeoutError extends NextRushError {
  readonly unitName: string;
  readonly timeoutMs: number;

  constructor(unitName: string, timeoutMs: number) {
    super(`Teardown unit "${unitName}" did not complete within ${String(timeoutMs)}ms`, {
      code: 'NR_CORE_TEARDOWN_TIMEOUT',
      details: { unitName, timeoutMs },
    });
    this.name = 'TeardownTimeoutError';
    this.unitName = unitName;
    this.timeoutMs = timeoutMs;
  }
}

export type TeardownBlockedReason = 'dependency-timeout' | 'dependency-rejected';

export class TeardownBlockedError extends NextRushError {
  readonly unitName: string;
  readonly blockedBy: readonly string[];
  readonly reason: TeardownBlockedReason;
  readonly remainingMs: number;

  constructor(
    unitName: string,
    blockedBy: readonly string[],
    reason: TeardownBlockedReason,
    remainingMs: number
  ) {
    super(
      `Teardown unit "${unitName}" was blocked by ${blockedBy.join(', ')} (${reason}).`,
      {
        code: 'NR_CORE_TEARDOWN_BLOCKED',
        details: { unitName, blockedBy, reason, remainingMs },
      }
    );
    this.name = 'TeardownBlockedError';
    this.unitName = unitName;
    this.blockedBy = blockedBy;
    this.reason = reason;
    this.remainingMs = remainingMs;
  }
}

export class TeardownCycleError extends NextRushError {
  readonly cycleNodes: readonly string[];

  constructor(cycleNodes: readonly string[]) {
    super(`Teardown dependency cycle detected involving: ${cycleNodes.join(', ')}.`, {
      code: 'NR_CORE_TEARDOWN_CYCLE',
      details: { cycleNodes },
    });
    this.name = 'TeardownCycleError';
    this.cycleNodes = cycleNodes;
  }
}

const UNBOUNDED_SIGNAL: AbortSignal = new AbortController().signal;

export function createUnboundedTeardownContext(): TeardownContext {
  return {
    signal: UNBOUNDED_SIGNAL,
    deadlineMs: Infinity,
    remainingMs: (): number => Infinity,
  };
}

export type TeardownRegistration =
  | {
      readonly kind: 'extension';
      readonly name: string;
      readonly needs: readonly string[];
      readonly extension: Extension<unknown>;
      readonly hasDestroy: boolean;
      readonly run: (ctx: TeardownContext) => void | Promise<void>;
      readonly ownedCloseHooks: (() => void | Promise<void>)[];
    }
  | {
      readonly kind: 'barrier';
      readonly name: string;
      readonly run: (ctx: TeardownContext) => void | Promise<void>;
    };

export function snapshotExtensionNeeds(needs: readonly string[] | undefined): readonly string[] {
  if (needs === undefined || needs.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const dep of needs) {
    if (!seen.has(dep)) {
      seen.add(dep);
      out.push(dep);
    }
  }
  return Object.freeze(out);
}

interface ExecutableTeardownNode {
  readonly name: string;
  readonly run: (ctx: TeardownContext) => void | Promise<void>;
  readonly registrationIndex: number;
  readonly kind: 'extension' | 'barrier';
}

export interface CompiledTeardownGraph {
  readonly nodes: readonly ExecutableTeardownNode[];
  readonly targets: readonly (readonly number[])[];
  readonly preds: readonly (readonly number[])[];
  readonly initialInDegree: Int32Array;
  readonly cycleNodes?: readonly string[];
  readonly cyclicNodeIndices?: ReadonlySet<number>;
}

function findKahnCycleIndices(
  n: number,
  targets: readonly (readonly number[])[]
): Set<number> | undefined {
  if (n === 0) return undefined;
  const inDegree = new Int32Array(n);
  for (let u = 0; u < n; u++) {
    for (const v of targets[u]!) {
      if (v !== u) {
        inDegree[v] = (inDegree[v] ?? 0) + 1;
      }
    }
  }
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    if (inDegree[i] === 0) queue[tail++] = i;
  }
  while (head < tail) {
    const u = queue[head++]!;
    for (const v of targets[u]!) {
      if (v === u) continue;
      const next = (inDegree[v] ?? 0) - 1;
      inDegree[v] = next;
      if (next === 0) queue[tail++] = v;
    }
  }
  if (tail === n) return undefined;

  const remaining = new Uint8Array(n);
  const outDegree = new Int32Array(n);
  const revTargets: number[][] = Array.from({ length: n }, () => []);
  for (let u = 0; u < n; u++) {
    if ((inDegree[u] ?? 0) > 0) remaining[u] = 1;
  }
  for (let u = 0; u < n; u++) {
    if (remaining[u] === 0) continue;
    for (const v of targets[u]!) {
      if (remaining[v] === 0) continue;
      if (u === v) {
        outDegree[u] = (outDegree[u] ?? 0) + 1;
        continue;
      }
      outDegree[u] = (outDegree[u] ?? 0) + 1;
      revTargets[v]!.push(u);
    }
  }
  head = 0;
  tail = 0;
  for (let i = 0; i < n; i++) {
    if (remaining[i] === 1 && outDegree[i] === 0) queue[tail++] = i;
  }
  while (head < tail) {
    const v = queue[head++]!;
    remaining[v] = 0;
    for (const u of revTargets[v]!) {
      if (remaining[u] === 0) continue;
      const next = (outDegree[u] ?? 0) - 1;
      outDegree[u] = next;
      if (next === 0) queue[tail++] = u;
    }
  }

  const cyclic = new Set<number>();
  for (let i = 0; i < n; i++) {
    if (remaining[i] === 1) cyclic.add(i);
  }
  return cyclic.size > 0 ? cyclic : undefined;
}

export function compileTeardownGraph(
  registrations: readonly TeardownRegistration[]
): CompiledTeardownGraph {
  const extEntries: Extract<TeardownRegistration, { readonly kind: 'extension' }>[] = [];
  const extByName = new Map<string, Extract<TeardownRegistration, { readonly kind: 'extension' }>>();
  const nodeIndexByExtName = new Map<string, number>();
  const nodes: ExecutableTeardownNode[] = [];

  for (let i = 0; i < registrations.length; i++) {
    const reg = registrations[i]!;
    if (reg.kind === 'extension') {
      extEntries.push(reg);
      extByName.set(reg.name, reg);
      if (reg.hasDestroy || reg.ownedCloseHooks.length > 0) {
        nodeIndexByExtName.set(reg.name, nodes.length);
        nodes.push({
          name: reg.name,
          run: reg.run,
          registrationIndex: i,
          kind: 'extension',
        });
      }
    } else {
      nodes.push({
        name: reg.name,
        run: reg.run,
        registrationIndex: i,
        kind: 'barrier',
      });
    }
  }

  let extCycleNodes: string[] | undefined;
  if (extEntries.length > 0) {
    const extIdxByName = new Map<string, number>();
    for (let i = 0; i < extEntries.length; i++) {
      extIdxByName.set(extEntries[i]!.name, i);
    }
    const extTargets: number[][] = Array.from({ length: extEntries.length }, () => []);
    for (let i = 0; i < extEntries.length; i++) {
      for (const depName of extEntries[i]!.needs) {
        const depIdx = extIdxByName.get(depName);
        if (depIdx !== undefined) extTargets[i]!.push(depIdx);
      }
    }
    const extCyclic = findKahnCycleIndices(extEntries.length, extTargets);
    if (extCyclic !== undefined) {
      extCycleNodes = [];
      for (const idx of extCyclic) extCycleNodes.push(extEntries[idx]!.name);
    }
  }
  const n = nodes.length;
  const targets: number[][] = Array.from({ length: n }, () => []);
  const preds: number[][] = Array.from({ length: n }, () => []);
  const inDegree = new Int32Array(n);

  const addEdge = (from: number, to: number): void => {
    if (from === to) return;
    const out = targets[from]!;
    if (out.includes(to)) return;
    out.push(to);
    preds[to]!.push(from);
    inDegree[to] = (inDegree[to] ?? 0) + 1;
  };

  for (const ext of extEntries) {
    const fromIdx = nodeIndexByExtName.get(ext.name);
    if (fromIdx === undefined) continue;
    const visited = new Set<string>();
    const stack: string[] = [...ext.needs];
    while (stack.length > 0) {
      const depName = stack.pop()!;
      if (visited.has(depName)) continue;
      visited.add(depName);
      const depIdx = nodeIndexByExtName.get(depName);
      if (depIdx !== undefined) {
        addEdge(fromIdx, depIdx);
        continue;
      }
      const passthrough = extByName.get(depName);
      if (passthrough !== undefined) {
        for (const nextDep of passthrough.needs) {
          stack.push(nextDep);
        }
      }
    }
  }

  let segmentStart = 0;
  let prevBarrierIdx = -1;
  for (let i = 0; i < n; i++) {
    if (nodes[i]!.kind !== 'barrier') continue;
    if (prevBarrierIdx !== -1) {
      addEdge(i, prevBarrierIdx);
    }
    for (let j = segmentStart; j < i; j++) {
      if (nodes[j]!.kind === 'extension') {
        addEdge(i, j);
      }
    }
    if (prevBarrierIdx !== -1) {
      for (let j = segmentStart; j < i; j++) {
        if (nodes[j]!.kind === 'extension') {
          addEdge(j, prevBarrierIdx);
        }
      }
    }
    prevBarrierIdx = i;
    segmentStart = i + 1;
  }
  if (prevBarrierIdx !== -1) {
    for (let j = segmentStart; j < n; j++) {
      if (nodes[j]!.kind === 'extension') {
        addEdge(j, prevBarrierIdx);
      }
    }
  }

  const cyclicNodeIndices = findKahnCycleIndices(n, targets) ?? new Set<number>();
  const cycleNames = new Set<string>(extCycleNodes);
  if (extCycleNodes !== undefined) {
    for (let i = 0; i < n; i++) {
      const node = nodes[i]!;
      if (node.kind === 'extension' && cycleNames.has(node.name)) {
        cyclicNodeIndices.add(i);
      }
    }
  }
  for (const idx of cyclicNodeIndices) {
    cycleNames.add(nodes[idx]!.name);
  }
  if (cycleNames.size > 0) {
    const isolatedInDegree = new Int32Array(n);
    for (let u = 0; u < n; u++) {
      if (cyclicNodeIndices.has(u)) continue;
      for (const v of targets[u]!) {
        if (!cyclicNodeIndices.has(v)) {
          isolatedInDegree[v] = (isolatedInDegree[v] ?? 0) + 1;
        }
      }
    }
    return {
      nodes,
      targets,
      preds,
      initialInDegree: isolatedInDegree,
      cycleNodes: Array.from(cycleNames),
      cyclicNodeIndices,
    };
  }

  return {
    nodes,
    targets,
    preds,
    initialInDegree: inDegree,
  };
}

const STATE_PENDING = 0;
const STATE_RUNNING = 1;
const STATE_DONE = 2;
const STATE_REJECTED = 3;
const STATE_TIMED_OUT = 4;
const STATE_BLOCKED = 5;
const STATE_CYCLIC = 6;

export async function runTeardownGraph(
  registrations: readonly TeardownRegistration[],
  options?: CloseOptions
): Promise<Error[]> {
  if (registrations.length === 0) return [];
  const graph = compileTeardownGraph(registrations);
  const errors: Error[] = [];
  if (graph.cycleNodes !== undefined) {
    errors.push(new TeardownCycleError(graph.cycleNodes));
  }
  const n = graph.nodes.length;
  if (n === 0) return errors;
  const cyclic = graph.cyclicNodeIndices;

  const timeoutMs = options?.timeout;
  const hasTimeout = timeoutMs !== undefined && timeoutMs !== Infinity;
  const boundedMs = hasTimeout
    ? Number.isFinite(timeoutMs)
      ? Math.min(Math.max(0, timeoutMs), 2_147_483_647)
      : 0
    : Infinity;
  const rejectionPolicy: TeardownRejectionPolicy =
    options?.onUnitRejection ?? 'release-dependents';

  const abortController = hasTimeout ? new AbortController() : undefined;
  const deadlineMs = hasTimeout ? performance.now() + boundedMs : Infinity;
  const ctx: TeardownContext = hasTimeout
    ? {
        signal: abortController!.signal,
        deadlineMs,
        remainingMs: (): number =>
          abortController!.signal.aborted ? 0 : Math.max(0, deadlineMs - performance.now()),
      }
    : createUnboundedTeardownContext();

  const inDegree = graph.initialInDegree.slice();
  const state = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qHead = 0;
  let qTail = 0;
  let active = 0;
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  for (let i = n - 1; i >= 0; i--) {
    if (cyclic?.has(i)) {
      state[i] = STATE_CYCLIC;
      continue;
    }
    if (inDegree[i] === 0) {
      queue[qTail++] = i;
    }
  }
  if (qTail === 0) return errors;

  return await new Promise<Error[]>((resolve) => {
    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      resolve(errors);
    };

    const collectBlockedSubgraph = (
      seedNodes: readonly number[],
      reason: TeardownBlockedReason,
      remainingAtBlock: number
    ): void => {
      const bfs = new Int32Array(n);
      let bHead = 0;
      let bTail = 0;
      for (const u of seedNodes) {
        for (const v of graph.targets[u]!) {
          if (state[v] === STATE_PENDING) {
            state[v] = STATE_BLOCKED;
            bfs[bTail++] = v;
          }
        }
      }
      while (bHead < bTail) {
        const u = bfs[bHead++]!;
        const blockedBy: string[] = [];
        for (const p of graph.preds[u]!) {
          const st = state[p];
          if (
            st === STATE_TIMED_OUT ||
            st === STATE_BLOCKED ||
            (reason === 'dependency-rejected' && st === STATE_REJECTED)
          ) {
            blockedBy.push(graph.nodes[p]!.name);
          }
        }
        errors.push(
          new TeardownBlockedError(
            graph.nodes[u]!.name,
            blockedBy.length > 0 ? blockedBy : ['unknown'],
            reason,
            remainingAtBlock
          )
        );
        for (const v of graph.targets[u]!) {
          if (state[v] === STATE_PENDING) {
            state[v] = STATE_BLOCKED;
            bfs[bTail++] = v;
          }
        }
      }
    };

    const onTimeout = (): void => {
      if (settled) return;
      const timedOutNodes: number[] = [];
      for (let i = 0; i < n; i++) {
        if (state[i] === STATE_RUNNING) {
          state[i] = STATE_TIMED_OUT;
          timedOutNodes.push(i);
          errors.push(new TeardownTimeoutError(graph.nodes[i]!.name, boundedMs));
        }
      }
      abortController!.abort();
      collectBlockedSubgraph(timedOutNodes, 'dependency-timeout', 0);
      finish();
    };

    const releaseTargets = (u: number): void => {
      for (const v of graph.targets[u]!) {
        if (state[v] !== STATE_PENDING) continue;
        inDegree[v] = (inDegree[v] ?? 0) - 1;
        if (inDegree[v] === 0) queue[qTail++] = v;
      }
      pump();
    };

    const pump = (): void => {
      while (!settled && qHead < qTail) {
        const u = queue[qHead++]!;
        if (state[u] !== STATE_PENDING) continue;
        state[u] = STATE_RUNNING;
        active++;
        const node = graph.nodes[u]!;
        Promise.resolve()
          .then(() => node.run(ctx))
          .then(
            (): void => {
              if (settled) return;
              state[u] = STATE_DONE;
              active--;
              releaseTargets(u);
              if (active === 0 && qHead >= qTail) finish();
            },
            (err: unknown): void => {
              if (settled) return;
              state[u] = STATE_REJECTED;
              active--;
              errors.push(toError(err));
              if (rejectionPolicy === 'release-dependents') {
                releaseTargets(u);
              } else {
                collectBlockedSubgraph([u], 'dependency-rejected', ctx.remainingMs());
              }
              if (active === 0 && qHead >= qTail) finish();
            }
          );
      }
      if (!settled && active === 0 && qHead >= qTail) {
        finish();
      }
    };

    if (hasTimeout) {
      timer = setTimeout(onTimeout, boundedMs);
    }
    pump();
  });
}
