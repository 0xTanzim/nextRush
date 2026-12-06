import { ERROR_BODY, MIDDLEWARE_BODY, MIDDLEWARE_HEADERS } from './servers/_shared/payloads.js';

function buildLargePostBody() {
  const items = [];
  let size = 0;
  let i = 0;
  const target = 1_572_864;
  while (size < target) {
    const item = { id: i, name: `item-${i}`, value: 'x'.repeat(50) };
    items.push(item);
    size += JSON.stringify(item).length + 1;
    i++;
  }
  return JSON.stringify({ items });
}

const LARGE_POST_BODY = buildLargePostBody();

export const SCENARIOS = [
  {
    id: 'hello-world',
    suites: ['core', 'quick'],
    name: 'Hello World',
    method: 'GET',
    path: '/',
    expectStatus: 200,
    description: 'Baseline framework overhead — minimal JSON response',
    category: 'baseline',
    identicalOutput: true,
  },
  {
    id: 'json-serialize',
    suites: ['core'],
    name: 'JSON Serialization',
    method: 'GET',
    path: '/json',
    expectStatus: 200,
    description: 'JSON serialization performance with moderate payload (~200 bytes)',
    category: 'serialization',
    identicalOutput: true,
  },
  {
    id: 'route-params',
    suites: ['core', 'quick'],
    name: 'Route Parameters',
    method: 'GET',
    path: '/users/12345',
    expectStatus: 200,
    description: 'Router parameter extraction',
    category: 'routing',
    identicalOutput: true,
  },
  {
    id: 'query-string',
    suites: ['core'],
    name: 'Query Strings',
    method: 'GET',
    path: '/search?q=benchmark&limit=10',
    expectStatus: 200,
    description: 'Query string parsing performance',
    category: 'parsing',
    identicalOutput: true,
    equalWork: false,
    workNotes:
      'Query parsers are not equivalent: NextRush fully decodes each pair and enforces parameter-count/' +
      'length limits plus __proto__/constructor/prototype key rejection, raw-node uses URLSearchParams ' +
      'with no limits, and Fastify uses find-my-way\u2019s parser. The least defensive implementation does ' +
      'the least work.',
  },
  {
    id: 'post-json',
    suites: ['core', 'quick'],
    name: 'POST JSON',
    method: 'POST',
    path: '/users',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'John Doe', email: 'john@example.com' }),
    expectStatus: 200,
    description: 'Request body parsing + JSON response',
    category: 'parsing',
    identicalOutput: true,
    volatileFields: ['user.id', 'user.createdAt'],
    equalWork: false,
    workNotes:
      'JSON body parsers are not equivalent: Fastify parses with secure-json-parse (prototype- and ' +
      'constructor-poisoning checks on by default), NextRush uses JSON.parse plus a nesting-depth ' +
      'check, and raw-node uses bare JSON.parse with no protection. Fastify does the most work here ' +
      'and raw-node the least, so this cell rewards the least protected parser.',
    variableLength: true,
  },
  {
    id: 'deep-route',
    name: 'Deep Route',
    method: 'GET',
    path: '/api/v1/orgs/123/teams/456/members/789',
    expectStatus: 200,
    description: 'Deep parameterized route',
    category: 'routing',
    identicalOutput: true,
  },
  {
    id: 'header-heavy',
    name: 'Header Heavy',
    method: 'GET',
    path: '/headers',
    headers: {
      Accept: 'application/json, text/plain, */*',
      'Accept-Encoding': 'identity',
      'Accept-Language': 'en-US,en;q=0.9',
      Authorization: 'Bearer bench-token',
      'Cache-Control': 'no-cache',
      Cookie: 'session=abc123; theme=dark',
      Referer: 'http://localhost/',
      'Sec-Fetch-Mode': 'cors',
      'User-Agent': 'nextrush-bench/1.0',
      'X-Forwarded-For': '203.0.113.7',
      'X-Forwarded-Proto': 'http',
      'X-Request-Id': 'bench-0001',
    },
    expectStatus: 200,
    description: 'Request header access with a realistic 12-header request; the handler reads two of them',
    category: 'headers',
    identicalOutput: true,
  },
  {
    id: 'middleware-stack',
    suites: ['core', 'quick'],
    name: 'Middleware Stack',
    method: 'GET',
    path: '/middleware',
    expectStatus: 200,
    description:
      '5 idiomatic middleware/hook layers, each setting one identical response header. ' +
      'Mechanisms differ per framework (Koa/Express/Hono/NextRush middleware chains, ' +
      'Fastify onRequest hooks, raw-node a manual function chain) — this measures each ' +
      "framework's own 5-layer dispatch cost, NOT an identical mechanism.",
    category: 'middleware',
    identicalOutput: false,
    expectedBody: MIDDLEWARE_BODY,
    expectedHeaders: MIDDLEWARE_HEADERS.map(({ name, value }) => ({ name: name.toLowerCase(), value })),
  },
  {
    id: 'error-handling',
    name: 'Error Handling',
    method: 'GET',
    path: '/error',
    expectStatus: 500,
    description:
      'Uncaught throw routed through each framework\'s idiomatic error handler (raw-node ' +
      'uses a local catch — it has no pipeline). Returns 500. Mechanisms differ.',
    category: 'error',
    identicalOutput: false,
    expectedBody: ERROR_BODY,
  },
  {
    id: 'large-json',
    name: 'Large JSON',
    method: 'GET',
    path: '/large-json',
    expectStatus: 200,
    description: 'Large payload serialization (~5KB JSON array)',
    category: 'serialization',
    identicalOutput: true,
  },
  {
    id: 'empty-response',
    name: 'Empty Response',
    method: 'GET',
    path: '/empty',
    expectStatus: 204,
    description: 'Absolute minimum — 204 No Content, zero serialization',
    category: 'baseline',
    identicalOutput: true,
  },
  {
    id: 'send-object',
    name: 'Send Object',
    method: 'GET',
    path: '/send-object',
    expectStatus: 200,
    description:
      'Dispatches a plain object through each framework\'s own response-serialization ' +
      'helper (not a pre-serialized string) — the general object-dispatch code path ' +
      'named by the performance reconciliation report\'s Rec 11 / F-09',
    category: 'serialization',
    identicalOutput: true,
  },
  {
    id: 'static-file',
    name: 'Static File',
    method: 'GET',
    path: '/static/bench.txt',
    expectStatus: 200,
    description:
      "Serves a small static file through each framework's own static-file middleware. " +
      'Header-set divergence across frameworks (accept-ranges, cache-control, etag, ' +
      "last-modified are present in some servers and not others) means this is each framework's " +
      'own idiomatic mechanism, not verified byte-identical work — like `middleware-stack` and ' +
      '`error-handling`, it is scored separately rather than folded into the headline score.',
    category: 'static',
    identicalOutput: false,
    nonEmptyBody: true,
    workNotes:
      'raw-node matches only the one literal fixture path and implements no traversal-safe resolver, ' +
      'so the baseline does strictly less work than every framework here — this cell is a mechanism ' +
      'comparison, not a like-for-like one.',
  },
  {
    id: 'large-post',
    name: 'Large POST Body',
    method: 'POST',
    path: '/large-post',
    headers: { 'Content-Type': 'application/json' },
    body: LARGE_POST_BODY,
    expectStatus: 200,
    description:
      'A request body at or above 1MB — measures body-parsing/response cost at a size ' +
      'distinct from the existing smaller `post-json` scenario (Rec 11)',
    category: 'parsing',
    identicalOutput: true,
    variableLength: true,
    equalWork: false,
    workNotes:
      'Same body-parser asymmetry as `post-json`. Additionally, `maxConnections` below caps this ' +
      'scenario to the lowest declared concurrency level, so it contributes no cells at the headline ' +
      'levels and is excluded from the score rather than counted as a cell nobody could be ranked in.',
    maxConnections: 8,
  },
  {
    id: 'high-params',
    suites: ['core'],
    name: 'High Params (8)',
    method: 'GET',
    path: '/hp/a0/a1/a2/a3/a4/a5/a6/a7',
    expectStatus: 200,
    description: '8-parameter dynamic route extraction',
    category: 'routing',
    identicalOutput: true,
  },
  {
    id: 'unicode-emoji',
    name: 'Unicode & Emoji Route',
    method: 'GET',
    path: '/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/user_%F0%9F%94%A5_99',
    expectStatus: 200,
    description: 'Percent-encoded UTF-8 emoji and Bengali route matching + param decoding',
    category: 'routing',
    identicalOutput: true,
  },
];

export const SUITE_ALL = 'all';

export function suiteNames(scenarios = SCENARIOS) {
  const tags = new Set(scenarios.flatMap((scenario) => scenario.suites ?? []));
  return [SUITE_ALL, ...[...tags].sort()];
}

export function scenariosInSuite(name, scenarios = SCENARIOS) {
  if (name === SUITE_ALL) return [...scenarios];
  return scenarios.filter((scenario) => scenario.suites?.includes(name));
}

export function describeSuites(scenarios = SCENARIOS) {
  return Object.fromEntries(suiteNames(scenarios).map((name) => [name, scenariosInSuite(name, scenarios).map((s) => s.id)]));
}

export const QUICK_SCENARIOS = scenariosInSuite('quick').map((s) => s.id);

export const CORE_SCENARIOS = scenariosInSuite('core').map((s) => s.id);

export function getScenario(id) {
  return SCENARIOS.find((s) => s.id === id);
}
