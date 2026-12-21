import { bench, run } from 'mitata';

import { createRouter } from '@nextrush/router';
import { formatMitataEnvelope } from './mitata-contract.mjs';

const router = createRouter();
router.get('/health', () => 'ok');
router.get('/api/v1/users/:id/posts/:postId', () => 'post');
for (let i = 0; i < 40; i++) {
  router.get(`/api/v1/resource-${i}/:id`, () => 'res');
}

bench('router.match.static', () => router.match('GET', '/health'));
bench('router.match.param', () => router.match('GET', '/api/v1/users/42/posts/99'));
bench('router.match.miss', () => router.match('GET', '/api/v1/nonexistent/route'));

if (import.meta.url === `file://${process.argv[1]}`) {
  const jsonMode = process.argv.includes('--json');
  const origWrite = process.stdout.write.bind(process.stdout);
  if (jsonMode) process.stdout.write = () => true;
  let result;
  try {
    result = await run({ colors: false });
  } finally {
    process.stdout.write = origWrite;
  }
  const envelopes = (result?.benchmarks ?? []).map((b) =>
    formatMitataEnvelope({
      name: b.alias,
      medianNs: b.runs?.[0]?.stats?.p50 ?? b.runs?.[0]?.stats?.avg ?? null,
      p99Ns: b.runs?.[0]?.stats?.p99 ?? null,
      minNs: b.runs?.[0]?.stats?.min ?? null,
      maxNs: b.runs?.[0]?.stats?.max ?? null,
      runtime: typeof Bun !== 'undefined' ? 'bun' : 'node',
      runtimeVersion: typeof Bun !== 'undefined' ? Bun.version : process.version,
    })
  );
  if (jsonMode) {
    console.log(JSON.stringify({ schema: 'nextrush-mitata/v1', evidenceTier: 'DIAGNOSTIC_ONLY', envelopes }, null, 2));
  }
}
