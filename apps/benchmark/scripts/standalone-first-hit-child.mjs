import { createRouter } from '@nextrush/router';

const n = parseInt(process.argv[2], 10);
if (!Number.isFinite(n) || n < 1) {
  console.error('Usage: node standalone-first-hit-child.mjs <routeCount>');
  process.exit(1);
}

function createCtx(path) {
  let nextFn;
  const rec = {
    method: 'GET',
    path,
    originalPath: path,
    status: 200,
    responded: false,
    body: undefined,
    params: {},
    state: {},
    set() {},
    getHeader() {
      return undefined;
    },
    send() {
      rec.responded = true;
      return rec;
    },
    json() {
      rec.responded = true;
      return rec;
    },
    setNext(fn) {
      nextFn = fn;
    },
    next() {
      return nextFn ? nextFn() : Promise.resolve();
    },
  };
  return rec;
}

const router = createRouter();
for (let i = 0; i < n; i++) {
  router.get(`/bench/${String(i)}`, () => undefined);
}
const middleware = router.routes();

const firstCtx = createCtx(`/bench/${String(n - 1)}`);
const firstStart = process.hrtime.bigint();
await middleware(firstCtx, () => Promise.resolve());
const firstHitMs = Number(process.hrtime.bigint() - firstStart) / 1e6;

for (let i = 0; i < n; i++) {
  await middleware(createCtx(`/bench/${String(i)}`), () => Promise.resolve());
}

const steadyStart = process.hrtime.bigint();
for (let i = 0; i < n; i++) {
  await middleware(createCtx(`/bench/${String(i)}`), () => Promise.resolve());
}
const steadyTotalMs = Number(process.hrtime.bigint() - steadyStart) / 1e6;

console.log(
  JSON.stringify({
    n,
    firstHitMs,
    steadyStateUs: (steadyTotalMs / n) * 1000,
  })
);
