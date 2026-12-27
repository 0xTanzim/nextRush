import { NextRushError, toError } from '@nextrush/errors';
import { parseIpv4Int, parseIpv6Groups } from '@nextrush/http-codec/net';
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
export const FLAGS_FROZEN = FLAG_RUNNING | FLAG_READY | FLAG_DRAINING;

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

function isValidProxyEntry(entry: unknown): entry is string {
  if (typeof entry !== 'string') return false;
  const trimmed = entry.trim();
  if (trimmed.length === 0 || trimmed.includes('%')) return false;
  const slash = trimmed.indexOf('/');
  if (slash === -1) {
    return parseIpv4Int(trimmed) !== undefined || parseIpv6Groups(trimmed) !== undefined;
  }
  const ipPart = trimmed.slice(0, slash);
  const prefixPart = trimmed.slice(slash + 1);
  if (prefixPart.length === 0 || !/^\d{1,3}$/.test(prefixPart)) return false;
  if (prefixPart.length > 1 && prefixPart.charCodeAt(0) === 48) return false;
  const prefix = Number(prefixPart);
  if (parseIpv4Int(ipPart) !== undefined) {
    return prefix >= 0 && prefix <= 32;
  }
  if (parseIpv6Groups(ipPart) !== undefined) {
    return prefix >= 0 && prefix <= 128;
  }
  return false;
}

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
          : `createApp({ proxy: ${String(proxy)} }) is invalid: use proxy: false, a positive safe integer hop count, or a non-empty array of valid IP/CIDR entries`;
      throw new NextRushError(message, { code: 'INVALID_PROXY_TRUST' });
    }
    return proxy;
  }
  if (Array.isArray(proxy)) {
    if (proxy.length === 0) {
      throw new NextRushError(
        "createApp({ proxy: [] }) is invalid: use proxy: false or a non-empty array of valid IP/CIDR entries",
        { code: 'INVALID_PROXY_TRUST' }
      );
    }
    const snapshot: string[] = [];
    for (let i = 0; i < proxy.length; i++) {
      const entry = proxy[i];
      if (!isValidProxyEntry(entry)) {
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
    `createApp({ proxy: ${String(proxy)} }) is invalid: use proxy: false, a positive safe integer hop count, or a non-empty array of valid IP/CIDR entries`,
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

function findCyclicNodeIndices(
  n: number,
  targets: readonly (readonly number[])[]
): Set<number> {
  let nextIndex = 0;
  const index = new Int32Array(n).fill(-1);
  const lowlink = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack: number[] = [];
  const cyclic = new Set<number>();

  const strongConnect = (v: number): void => {
    index[v] = nextIndex;
    lowlink[v] = nextIndex;
    nextIndex++;
    stack.push(v);
    onStack[v] = 1;

    for (const w of targets[v]!) {
      if (index[w] === -1) {
        strongConnect(w);
        lowlink[v] = Math.min(lowlink[v] ?? 0, lowlink[w] ?? 0);
      } else if (onStack[w] === 1) {
        lowlink[v] = Math.min(lowlink[v] ?? 0, index[w] ?? 0);
      }
    }

    if (lowlink[v] === index[v]) {
      const scc: number[] = [];
      let w = -1;
      do {
        w = stack.pop()!;
        onStack[w] = 0;
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1 || targets[v]!.includes(v)) {
        for (const id of scc) cyclic.add(id);
      }
    }
  };

  for (let i = 0; i < n; i++) {
    if (index[i] === -1) strongConnect(i);
  }
  return cyclic;
}

function findExtensionCycle(
  extEntries: readonly Extract<TeardownRegistration, { readonly kind: 'extension' }>[]
): readonly string[] | undefined {
  const count = extEntries.length;
  if (count === 0) return undefined;
  const indexByName = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    indexByName.set(extEntries[i]!.name, i);
  }
  const color = new Uint8Array(count);
  const stack: number[] = [];
  const cycleSet = new Set<string>();

  const dfs = (u: number): void => {
    color[u] = 1;
    stack.push(u);
    for (const depName of extEntries[u]!.needs) {
      const v = indexByName.get(depName);
      if (v === undefined) continue;
      if (color[v] === 1) {
        for (let k = stack.length - 1; k >= 0; k--) {
          const idx = stack[k]!;
          cycleSet.add(extEntries[idx]!.name);
          if (idx === v) break;
        }
      } else if (color[v] === 0) {
        dfs(v);
      }
    }
    stack.pop();
    color[u] = 2;
  };

  for (let i = 0; i < count; i++) {
    if (color[i] === 0) dfs(i);
  }
  return cycleSet.size > 0 ? Array.from(cycleSet) : undefined;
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

  const extCycleNodes = findExtensionCycle(extEntries);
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

  const cyclicNodeIndices = findCyclicNodeIndices(n, targets);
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
