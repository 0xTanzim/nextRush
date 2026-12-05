/**
 * Isolated in-process micro-benchmark comparing:
 *   1. Legacy-style per-request dynamic DI + child-container clone + param loop + reduceRight interceptors
 *   2. RFC-051 boot-compiled singleton route closure (0 DI lookups, 0 args[], sync fast path)
 *   3. RFC-051 boot-compiled request-scoped route closure (dense unknown[] slot array)
 *
 * NOTE: This is an isolated in-process synthetic dispatch benchmark, NOT a full HTTP wire benchmark.
 */
import { performance } from 'node:perf_hooks';
import { Service, createContainer } from '@nextrush/di';
import {
  defineController,
  registerControllers,
  type AppLike,
  type RouteContext,
  type RouteHandler,
} from '@nextrush/class';

class BenchRepo {
  find(id: string) {
    return { id, ok: true };
  }
}
Service({ scope: 'singleton' })(BenchRepo);

class SingletonCtrl {
  static readonly inject = [BenchRepo] as const;
  readonly repo: BenchRepo;
  constructor(repo: BenchRepo) {
    this.repo = repo;
  }
  getUser(id: string) {
    return this.repo.find(id);
  }
}

class BenchReqId {
  readonly id = 1;
}
Service({ scope: 'request' })(BenchReqId);

class RequestCtrl {
  static readonly inject = [BenchRepo, BenchReqId] as const;
  readonly repo: BenchRepo;
  private readonly reqId: BenchReqId;
  constructor(repo: BenchRepo, reqId: BenchReqId) {
    this.repo = repo;
    this.reqId = reqId;
  }
  getUser(id: string) {
    return { ...this.repo.find(id), reqId: this.reqId.id };
  }
}

const WiredSingleton = defineController({
  target: SingletonCtrl,
  prefix: '/s',
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});

const WiredRequest = defineController({
  target: RequestCtrl,
  prefix: '/r',
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});

const routes = new Map<string, RouteHandler>();
const app: AppLike = {
  route(m, p, h) {
    routes.set(`${m} ${p}`, h);
  },
};

registerControllers(app, [WiredSingleton, WiredRequest], {
  providers: [BenchRepo, BenchReqId],
});

const compiledSingletonHandler = routes.get('GET /s/:id')!;
const compiledRequestHandler = routes.get('GET /r/:id')!;

// Simulated legacy v3 pattern: per-request container.resolve + child clone + param loop
const legacyContainer = createContainer();
legacyContainer.register(BenchRepo, { useClass: BenchRepo });
legacyContainer.register(BenchReqId, { useClass: BenchReqId }, { scope: 'request' });
legacyContainer.register(SingletonCtrl, { useClass: SingletonCtrl });
legacyContainer.register(RequestCtrl, { useClass: RequestCtrl }, { scope: 'request' });

const paramMeta = [{ source: 'param' as const, key: 'id' }];

const legacySingletonHandler: RouteHandler = async (ctx) => {
  const ctrl = legacyContainer.resolve(SingletonCtrl);
  const args = paramMeta.map((p) => ctx.params[p.key]);
  const result = ctrl.getUser(args[0]!);
  return ctx.json(result);
};

const legacyRequestHandler: RouteHandler = async (ctx) => {
  const child = legacyContainer.createChild();
  const ctrl = child.resolve(RequestCtrl);
  const args = paramMeta.map((p) => ctx.params[p.key]);
  const result = ctrl.getUser(args[0]!);
  return ctx.json(result);
};

let sink: unknown;
const makeCtx = (): RouteContext => ({
  method: 'GET',
  path: '/42',
  params: { id: '42' },
  query: {},
  headers: {},
  state: {},
  responded: false,
  status: 200,
  set() {
    return this;
  },
  json(data) {
    sink = data;
    return data;
  },
  send(data?: unknown) {
    sink = data;
    return data;
  },
});

async function runCase(name: string, fn: (ctx: RouteContext) => unknown, iters: number) {
  const ctx = makeCtx();
  // Warmup
  for (let i = 0; i < 10_000; i++) {
    await fn(ctx);
  }
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) {
    const out = fn(ctx);
    if (out instanceof Promise) await out;
  }
  const ms = performance.now() - t0;
  const nsPerOp = (ms * 1e6) / iters;
  const opsPerSec = Math.round((iters / ms) * 1000);
  console.log(`${name.padEnd(42)} | ${nsPerOp.toFixed(1).padStart(8)} ns/op | ${opsPerSec.toLocaleString().padStart(12)} ops/sec`);
  void sink;
}

const ITERS = 200_000;
console.log(`Isolated in-process synthetic dispatch benchmark (${ITERS.toLocaleString()} iterations):`);
await runCase('Legacy dynamic singleton + param loop', legacySingletonHandler, ITERS);
await runCase('RFC-051 compiled singleton (sync fast)', compiledSingletonHandler, ITERS);
await runCase('Legacy child-container request scope', legacyRequestHandler, ITERS);
await runCase('RFC-051 compiled slot-array req scope', compiledRequestHandler, ITERS);
