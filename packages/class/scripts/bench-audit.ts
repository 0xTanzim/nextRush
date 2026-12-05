/**
 * Comprehensive Multi-Run CPU + Heap + RSS Audit Benchmark for @nextrush/class + @nextrush/di v4.4.
 * Reports 5-run median + [min..max] spread (AGENTS.md §7 benchmark hygiene) across 16 scenarios:
 *   1..12. Core GET, DI Tree/SSA/Compact, Guard, Interceptor, Filter, @Validate, OnRequestEnd
 *  13. POST @Body() + @HttpCode(201) (fused status-only settler!)
 *  14. PATCH (@Param('id'), @Body()) (2-param register-direct, 0 args[] array!)
 *  15. PUT (@Param('id'), @Body('name'), @Header('x-key')) (3-param register-direct!)
 *  16. GET (@Param, @Query, @Header, @Ctx) (4-param register-direct!)
 *
 * NOTE: Isolated in-process synthetic dispatch benchmark (not full HTTP wire I/O).
 */
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import {
  Service,
  defineController,
  registerControllers,
  type AppLike,
  type CanActivate,
  type GuardContext,
  type OnRequestEnd,
  type RouteContext,
  type RouteHandler,
  type StandardSchemaV1,
} from '@nextrush/class';

class BenchRepo {
  find(id: string) {
    return { id, ok: true };
  }
}
Service({ scope: 'singleton' })(BenchRepo);

class BenchReqTracker {
  readonly seq = 1;
}
Service({ scope: 'request' })(BenchReqTracker);

class BenchSharedReqUser {
  readonly role = 'admin';
}
Service({ scope: 'request' })(BenchSharedReqUser);

class BenchDiamondGuard implements CanActivate {
  static readonly inject = [BenchSharedReqUser] as const;
  private readonly user: BenchSharedReqUser;
  constructor(user: BenchSharedReqUser) {
    this.user = user;
  }
  canActivate(_ctx: GuardContext): boolean {
    return this.user.role === 'admin';
  }
}

class BenchDisposableSession implements OnRequestEnd {
  closed = false;
  onRequestEnd(): void {
    this.closed = true;
  }
}
Service({ scope: 'request' })(BenchDisposableSession);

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

class ReqCtrl {
  static readonly inject = [BenchRepo, BenchReqTracker] as const;
  readonly repo: BenchRepo;
  private readonly tracker: BenchReqTracker;
  constructor(repo: BenchRepo, tracker: BenchReqTracker) {
    this.repo = repo;
    this.tracker = tracker;
  }
  getUser(id: string) {
    return { id, seq: this.tracker.seq };
  }
}

class DiamondCtrl {
  static readonly inject = [BenchSharedReqUser] as const;
  private readonly user: BenchSharedReqUser;
  constructor(user: BenchSharedReqUser) {
    this.user = user;
  }
  getUser(id: string) {
    return { id, role: this.user.role };
  }
}

class GuardedCtrl {
  static readonly inject = [BenchRepo] as const;
  readonly repo: BenchRepo;
  constructor(repo: BenchRepo) {
    this.repo = repo;
  }
  getUser(id: string) {
    return this.repo.find(id);
  }
}

class InterceptedCtrl {
  static readonly inject = [BenchRepo] as const;
  readonly repo: BenchRepo;
  constructor(repo: BenchRepo) {
    this.repo = repo;
  }
  getUser(id: string) {
    return this.repo.find(id);
  }
}

class FilteredCtrl {
  static readonly inject = [BenchRepo] as const;
  readonly repo: BenchRepo;
  constructor(repo: BenchRepo) {
    this.repo = repo;
  }
  getUser(id: string) {
    return this.repo.find(id);
  }
}

class ValidatedCtrl {
  create(body: { name: string }) {
    return body;
  }
}

class DisposableCtrl {
  static readonly inject = [BenchDisposableSession] as const;
  private readonly session: BenchDisposableSession;
  constructor(session: BenchDisposableSession) {
    this.session = session;
  }
  getUser(id: string) {
    return { id, closed: this.session.closed };
  }
}

class BenchSsaOrders {
  static readonly inject = [BenchSharedReqUser] as const;
  readonly user: BenchSharedReqUser;
  constructor(user: BenchSharedReqUser) {
    this.user = user;
  }
}
Service({ scope: 'request' })(BenchSsaOrders);

class BenchSsaAudit {
  static readonly inject = [BenchSharedReqUser] as const;
  readonly user: BenchSharedReqUser;
  constructor(user: BenchSharedReqUser) {
    this.user = user;
  }
}
Service({ scope: 'request' })(BenchSsaAudit);

class SsaDiamondCtrl {
  static readonly inject = [BenchSsaOrders, BenchSsaAudit] as const;
  private readonly orders: BenchSsaOrders;
  private readonly audit: BenchSsaAudit;
  constructor(orders: BenchSsaOrders, audit: BenchSsaAudit) {
    this.orders = orders;
    this.audit = audit;
  }
  checkout(id: string) {
    return { id, ok: this.orders.user === this.audit.user };
  }
}

class FourDepReqCtrl {
  static readonly inject = [BenchRepo, BenchReqTracker, BenchRepo, BenchRepo] as const;
  private readonly r0: BenchRepo;
  private readonly tracker: BenchReqTracker;
  private readonly r2: BenchRepo;
  private readonly r3: BenchRepo;
  constructor(r0: BenchRepo, tracker: BenchReqTracker, r2: BenchRepo, r3: BenchRepo) {
    this.r0 = r0;
    this.tracker = tracker;
    this.r2 = r2;
    this.r3 = r3;
  }
  run(id: string) {
    return { id, seq: this.tracker.seq, ok: this.r0 === this.r2 && this.r2 === this.r3 };
  }
}

class CrudWriteCtrl {
  static readonly inject = [BenchRepo] as const;
  readonly repo: BenchRepo;
  constructor(repo: BenchRepo) {
    this.repo = repo;
  }
  create(body: { name: string }) {
    return { ok: true, name: body.name };
  }
  patch(id: string, body: { name: string }) {
    return { id, name: body.name };
  }
  put(id: string, name: string, key: string) {
    return { id, name, key };
  }
  quad(id: string, tab: string, key: string, ctx: RouteContext) {
    return { id, tab, key, m: ctx.method };
  }
}

const syncBodySchema: StandardSchemaV1<unknown, { name: string }> = {
  '~standard': {
    version: 1,
    vendor: 'bench',
    validate(val: unknown) {
      if (val && typeof val === 'object' && typeof (val as { name?: unknown }).name === 'string') {
        return { value: val as { name: string } };
      }
      return { issues: [{ message: 'name required' }] };
    },
  },
};

const W1 = defineController({
  target: SingletonCtrl,
  prefix: '/s',
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});
const W2 = defineController({
  target: ReqCtrl,
  prefix: '/r',
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});
const W3 = defineController({
  target: DiamondCtrl,
  prefix: '/d',
  guards: [BenchDiamondGuard],
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});
const W4 = defineController({
  target: GuardedCtrl,
  prefix: '/g',
  guards: [(g) => g.get('x-key') === 'ok'],
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});
const W5 = defineController({
  target: InterceptedCtrl,
  prefix: '/i',
  interceptors: [
    (_c, next) => next(),
    (_c, next) => next(),
  ],
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});
const W6 = defineController({
  target: FilteredCtrl,
  prefix: '/f',
  filters: [{ catch: (_err, ctx) => ctx.json({ err: true }, 500) }],
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});
const W7 = defineController({
  target: ValidatedCtrl,
  prefix: '/v',
  routes: [
    {
      method: 'POST',
      path: '/',
      handler: 'create',
      validate: syncBodySchema,
      params: [{ source: 'validated', key: 'body' }],
    },
  ],
});
const W8 = defineController({
  target: DisposableCtrl,
  prefix: '/disp',
  routes: [{ method: 'GET', path: '/:id', handler: 'getUser', params: [{ source: 'param', key: 'id' }] }],
});
const W9 = defineController({
  target: SsaDiamondCtrl,
  prefix: '/ssa',
  routes: [{ method: 'GET', path: '/:id', handler: 'checkout', params: [{ source: 'param', key: 'id' }] }],
});
const W10 = defineController({
  target: FourDepReqCtrl,
  prefix: '/four',
  routes: [{ method: 'GET', path: '/:id', handler: 'run', params: [{ source: 'param', key: 'id' }] }],
});
const W11 = defineController({
  target: CrudWriteCtrl,
  prefix: '/crud',
  routes: [
    {
      method: 'POST',
      path: '/',
      handler: 'create',
      statusCode: 201,
      params: [{ source: 'body' }],
    },
    {
      method: 'PATCH',
      path: '/:id',
      handler: 'patch',
      params: [
        { source: 'param', key: 'id' },
        { source: 'body' },
      ],
    },
    {
      method: 'PUT',
      path: '/:id',
      handler: 'put',
      params: [
        { source: 'param', key: 'id' },
        { source: 'body', key: 'name' },
        { source: 'header', key: 'x-key' },
      ],
    },
    {
      method: 'GET',
      path: '/quad/:id',
      handler: 'quad',
      params: [
        { source: 'param', key: 'id' },
        { source: 'query', key: 'tab' },
        { source: 'header', key: 'x-key' },
        { source: 'ctx' },
      ],
    },
  ],
});

const routes = new Map<string, RouteHandler>();
const app: AppLike = {
  route(m, p, h) {
    routes.set(`${m} ${p}`, h);
  },
};

// Include 50 unrelated request-scoped providers to prove compact/tree Data-Oriented isolation!
const extraProviders = Array.from({ length: 50 }, (_, i) => ({
  provide: `APP_REQ_SVC_${i}`,
  provider: { useValue: i },
  options: { scope: 'request' as const },
}));

const reg = registerControllers(app, [W1, W2, W3, W4, W5, W6, W7, W8, W9, W10, W11], {
  providers: [
    BenchRepo,
    BenchReqTracker,
    BenchSharedReqUser,
    BenchDisposableSession,
    BenchSsaOrders,
    BenchSsaAudit,
    ...extraProviders,
  ],
});

let sink: unknown;
const makeCtx = (xKey: string): RouteContext => ({
  method: 'GET',
  path: '/42',
  params: { id: '42' },
  query: { tab: 'main' },
  headers: { 'x-key': xKey },
  body: { name: 'Ada' },
  state: {},
  responded: false,
  get(k: string) {
    return k === 'x-key' ? xKey : undefined;
  },
  status: 200,
  set() {
    return this;
  },
  json(d: unknown) {
    sink = d;
    return d;
  },
  send(d?: unknown) {
    sink = d;
    return d;
  },
});

const okCtx = makeCtx('ok');
const deniedCtx = makeCtx('bad');
const invalidBodyCtx: RouteContext = { ...makeCtx('ok'), body: { name: 123 } };

const forceGC = () => {
  const g = globalThis as unknown as { Bun?: { gc?: (sync: boolean) => void }; gc?: () => void };
  if (typeof g.Bun?.gc === 'function') g.Bun.gc(true);
  else if (typeof g.gc === 'function') g.gc();
};

async function bench(label: string, fn: RouteHandler, ctx: RouteContext, iters = 200_000, runs = 5) {
  // Run GC ONCE before warmup (NOT inside timed loop!) so V8 TurboFan weak dependent code
  // is not flushed between runs (AGENTS.md §7 steady-state JIT methodology).
  forceGC();
  for (let i = 0; i < 60_000; i++) {
    const r = fn(ctx);
    if (r instanceof Promise) await r;
  }

  const samples: number[] = [];
  let lastHeapKB = 0;

  for (let run = 0; run < runs; run++) {
    const m0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      const r = fn(ctx);
      if (r instanceof Promise) await r;
    }
    const ms = performance.now() - t0;
    const m1 = process.memoryUsage().heapUsed;
    samples.push((ms * 1e6) / iters);
    lastHeapKB = Math.max(0, (m1 - m0) / 1024);
  }

  samples.sort((a, b) => a - b);
  const min = samples[0]!;
  const med = samples[Math.floor(runs / 2)]!;
  const max = samples[runs - 1]!;
  const ops = Math.round(1e9 / med);
  const rssMB = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);

  console.log(
    `${label.padEnd(42)} | med ${med.toFixed(1).padStart(5)} ns/op [${min.toFixed(1)}..${max.toFixed(1)}] | ${ops.toLocaleString().padStart(10)} ops/s | rss=${rssMB.padStart(5)}MB`,
  );
  void sink;
  void lastHeapKB;
}

const g = globalThis as unknown as { Bun?: { version: string } };
const rtName = g.Bun
  ? `Bun ${g.Bun.version} (JSC)`
  : `Node ${process.version} (V8 ${process.versions.v8})`;
const totalRamGB = (os.totalmem() / 1024 ** 3).toFixed(1);
const cpuCount = os.cpus().length;
const ssaRoute = reg.graph.routes.find((r) => r.key === 'GET /ssa/:id')!;

console.log(
  `=== v4.4 AUDIT BENCHMARK | ${rtName} | ${os.platform()}/${os.arch()} ${cpuCount} vCPU ${totalRamGB} GiB RAM ===`,
);
console.log(
  `    (5 runs x 200k iters, app requestSlotCount=${reg.graph.requestSlotCount}, ssaPlan=${ssaRoute.allocationPlan}/${ssaRoute.localSlotCount} slots)`,
);
await bench('1. GET Singleton 1-param (sync)', routes.get('GET /s/:id')!, okCtx);
await bench('2. GET Req-scoped Tree (0 slots!)', routes.get('GET /r/:id')!, okCtx);
await bench('3. GET Req Diamond (Guard+Ctrl, 1 slot)', routes.get('GET /d/:id')!, okCtx);
await bench('4. GET Sync-guarded 1-param (allow)', routes.get('GET /g/:id')!, okCtx);
await bench('5. GET Guard 403 reject (0 stacktrace)', routes.get('GET /g/:id')!, deniedCtx);
await bench('6. GET 2x Sync-intercepted 1-param', routes.get('GET /i/:id')!, okCtx);
await bench('7. GET Filtered 1-param (no throw)', routes.get('GET /f/:id')!, okCtx);
await bench('8. POST @Validate(body) (valid)', routes.get('POST /v')!, okCtx);
await bench('9. GET OnRequestEnd sync disposal', routes.get('GET /disp/:id')!, okCtx);
await bench('10. GET Single-root SSA Diamond (0 slots!)', routes.get('GET /ssa/:id')!, okCtx);
await bench('11. GET 4-dep SoA Request Controller', routes.get('GET /four/:id')!, okCtx);
await bench('12. POST Invalid @Validate 400 (0 stack)', routes.get('POST /v')!, invalidBodyCtx);
await bench('13. POST @Body() + @HttpCode(201) fused', routes.get('POST /crud')!, okCtx);
await bench('14. PATCH (@Param, @Body) 2-param reg', routes.get('PATCH /crud/:id')!, okCtx);
await bench('15. PUT (@Param, @Body(k), @Header) 3-arg', routes.get('PUT /crud/:id')!, okCtx);
await bench('16. GET (@Param,@Query,@Header,@Ctx) 4-arg', routes.get('GET /crud/quad/:id')!, okCtx);
