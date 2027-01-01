import type { ChapterVisualizerId } from '@/components/studio/chapter-visualizer';
import type { SandboxRequest, SandboxRunResult, SandboxTrack } from '../sandbox/contracts';

export interface TutorialCheckpoint {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly expected?: string;
  readonly actual?: (result: SandboxRunResult) => string;
  readonly check: (result: SandboxRunResult) => boolean;
}

export interface TutorialSection {
  readonly heading: string;
  readonly body: string;
  readonly code?: string;
}

export interface TutorialChapter {
  readonly slug: string;
  readonly number: string;
  readonly title: string;
  readonly summary: string;
  readonly duration: string;
  readonly difficulty: 'Beginner' | 'Intermediate';
  readonly track: SandboxTrack;
  readonly filename: string;
  readonly docsHref: string;
  readonly whyItMatters: string;
  readonly visualizerId: ChapterVisualizerId;
  readonly tryThisPrompt: string;
  readonly request: SandboxRequest;
  readonly sections: readonly TutorialSection[];
  readonly starterCode: string;
  readonly solutionCode: string;
  readonly checkpoints: readonly TutorialCheckpoint[];
}

function parseJsonObject(body: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export const TUTORIAL_CHAPTERS: readonly TutorialChapter[] = [
  {
    slug: 'hello-nextrush',
    number: '01',
    title: 'Hello NextRush',
    summary: 'Create an app, mount a router, and return your first JSON response.',
    duration: '4 min',
    difficulty: 'Beginner',
    track: 'functional',
    filename: 'src/app.ts',
    docsHref: '/docs/getting-started/quick-start',
    whyItMatters: 'Without explicit registration, hidden hooks make production bugs impossible to trace.',
    visualizerId: 'ir-compiler',
    tryThisPrompt: 'Open the X-Ray IR tab to see the real planHash and compiled route generated for your app.',
    request: { method: 'GET', path: '/api/hello', headers: {} },
    sections: [
      {
        heading: 'Explicit by default',
        body: 'NextRush mounts nothing behind your back. You create an application with createApp(), register routes on a router or the app, and export default app so runtimes and the browser sandbox can invoke it via toFetchHandler(app).',
        code: "import { createApp, createRouter } from 'nextrush';\nconst app = createApp();\nconst api = createRouter();",
      },
      {
        heading: 'Your task',
        body: 'Update the GET /hello handler so it returns HTTP 200 with a JSON object containing message: "Hello NextRush!" and ok: true.',
      },
    ],
    starterCode: `import { createApp, createRouter } from 'nextrush';

const app = createApp();
const api = createRouter();

api.get('/hello', (ctx) => {
  ctx.json({ message: 'Replace me' }, 200);
});

app.route('/api', api);

export default app;
`,
    solutionCode: `import { createApp, createRouter } from 'nextrush';

const app = createApp();
const api = createRouter();

api.get('/hello', (ctx) => {
  ctx.json({ message: 'Hello NextRush!', ok: true }, 200);
});

app.route('/api', api);

export default app;
`,
    checkpoints: [
      {
        id: 'status-200',
        label: 'Returns HTTP 200',
        hint: 'Pass 200 as the second argument to ctx.json(data, 200).',
        expected: '200',
        actual: (res) => String(res.status || 'ERR'),
        check: (res) => res.status === 200,
      },
      {
        id: 'message-match',
        label: 'JSON includes message: "Hello NextRush!"',
        hint: 'Set the message property to "Hello NextRush!".',
        expected: '"Hello NextRush!"',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.message ?? null),
        check: (res) => parseJsonObject(res.body)?.message === 'Hello NextRush!',
      },
      {
        id: 'ok-true',
        label: 'JSON includes ok: true',
        hint: 'Add ok: true to the response payload.',
        expected: 'true',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.ok ?? null),
        check: (res) => parseJsonObject(res.body)?.ok === true,
      },
    ],
  },
  {
    slug: 'routing-and-params',
    number: '02',
    title: 'Routing & typed params',
    summary: 'Constrain path parameters with :id<int> in the Segment Trie.',
    duration: '5 min',
    difficulty: 'Beginner',
    track: 'functional',
    filename: 'src/routes/users.ts',
    docsHref: '/docs/concepts/routing',
    whyItMatters: 'Regex and unchecked string params leak bad inputs deep into handlers and databases.',
    visualizerId: 'segment-trie',
    tryThisPrompt: 'Open Flight 3D and scrub through Stage 3 to watch the Segment Trie match /users/:id<int>.',
    request: { method: 'GET', path: '/users/42', headers: {} },
    sections: [
      {
        heading: 'Segment Trie constraints',
        body: 'Route parameters like :id<int> are validated directly inside the Segment Trie before your handler runs. Non-integer paths like /users/abc return 404 automatically.',
        code: "users.get('/:id<int>', (ctx) => {\n  const id = Number(ctx.params.id);\n  ctx.json({ id });\n});",
      },
      {
        heading: 'Your task',
        body: 'Register a GET /:id<int> route on the users router that converts ctx.params.id with Number() and returns { id: 42, matched: true }.',
      },
    ],
    starterCode: `import { createApp, createRouter } from 'nextrush';

const app = createApp();
const users = createRouter();

users.get('/', (ctx) => {
  ctx.json([{ id: 42, name: 'Ada' }]);
});

// Add users.get('/:id<int>', ...) here

app.route('/users', users);

export default app;
`,
    solutionCode: `import { createApp, createRouter } from 'nextrush';

const app = createApp();
const users = createRouter();

users.get('/', (ctx) => {
  ctx.json([{ id: 42, name: 'Ada' }]);
});

users.get('/:id<int>', (ctx) => {
  const id = Number(ctx.params.id);
  ctx.json({ id, matched: true }, 200);
});

app.route('/users', users);

export default app;
`,
    checkpoints: [
      {
        id: 'status-200',
        label: 'Matches GET /users/42 with HTTP 200',
        hint: 'Mount users.get("/:id<int>", ...) before export default app.',
        expected: '200',
        actual: (res) => String(res.status || 'ERR'),
        check: (res) => res.status === 200,
      },
      {
        id: 'numeric-id',
        label: 'Returns numeric id: 42 (not string "42")',
        hint: 'Use Number(ctx.params.id) because route params arrive as strings.',
        expected: '42',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.id ?? null),
        check: (res) => parseJsonObject(res.body)?.id === 42,
      },
      {
        id: 'matched-flag',
        label: 'Includes matched: true in JSON body',
        hint: 'Return { id, matched: true } from ctx.json().',
        expected: 'true',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.matched ?? null),
        check: (res) => parseJsonObject(res.body)?.matched === true,
      },
    ],
  },
  {
    slug: 'responses-and-status',
    number: '03',
    title: 'Responses & headers',
    summary: 'Set explicit status codes and custom headers with ctx.set().',
    duration: '5 min',
    difficulty: 'Beginner',
    track: 'functional',
    filename: 'src/app.ts',
    docsHref: '/docs/concepts/context',
    whyItMatters: 'Ambiguous 200 OK responses break HTTP caches, SDKs, and AI tool callers.',
    visualizerId: 'context-anatomy',
    tryThisPrompt: 'Open X-Ray IR and compare the POST route stage count with a GET route.',
    request: {
      method: 'POST',
      path: '/api/items',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Widget' }),
    },
    sections: [
      {
        heading: 'Explicit response control',
        body: 'Write headers with ctx.set(name, value) before calling ctx.json(payload, status). Keep status codes explicit so clients and AI agents can handle 201 Created deterministically.',
        code: "ctx.set('x-resource', 'item');\nctx.json({ created: true }, 201);",
      },
      {
        heading: 'Your task',
        body: 'Set response header x-resource to "item" and return HTTP 201 with { created: true }.',
      },
    ],
    starterCode: `import { createApp } from 'nextrush';

const app = createApp();

app.post('/api/items', (ctx) => {
  ctx.json({ created: false }, 200);
});

export default app;
`,
    solutionCode: `import { createApp } from 'nextrush';

const app = createApp();

app.post('/api/items', (ctx) => {
  ctx.set('x-resource', 'item');
  ctx.json({ created: true }, 201);
});

export default app;
`,
    checkpoints: [
      {
        id: 'status-201',
        label: 'Returns HTTP 201 Created',
        hint: 'Pass 201 as the status code to ctx.json({ created: true }, 201).',
        expected: '201',
        actual: (res) => String(res.status || 'ERR'),
        check: (res) => res.status === 201,
      },
      {
        id: 'header-resource',
        label: 'Sets header x-resource: item',
        hint: 'Call ctx.set("x-resource", "item") before writing the response.',
        expected: '"item"',
        actual: (res) => (res.headers['x-resource'] ? JSON.stringify(res.headers['x-resource']) : 'missing'),
        check: (res) => res.headers['x-resource'] === 'item',
      },
      {
        id: 'created-true',
        label: 'Returns { created: true }',
        hint: 'Set created: true inside the JSON response.',
        expected: 'true',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.created ?? null),
        check: (res) => parseJsonObject(res.body)?.created === true,
      },
    ],
  },
  {
    slug: 'middleware-onion',
    number: '04',
    title: 'Middleware & 401 guard',
    summary: 'Short-circuit unauthorized requests before the route handler runs.',
    duration: '6 min',
    difficulty: 'Beginner',
    track: 'functional',
    filename: 'src/app.ts',
    docsHref: '/docs/concepts/middleware',
    whyItMatters: 'One missing early return lets unauthenticated traffic reach sensitive handlers.',
    visualizerId: 'middleware-onion',
    tryThisPrompt: 'Open Flight 3D and hit 0.25x Replay to watch the packet stop at Middleware before reaching the handler.',
    request: { method: 'GET', path: '/api/profile', headers: {} },
    sections: [
      {
        heading: 'The onion flow',
        body: 'Middleware wraps downstream handlers via (ctx, next) => await next(). Returning early without calling next() short-circuits the request and prevents the route handler from running.',
        code: "app.use(async (ctx, next) => {\n  if (!ctx.get('authorization')) {\n    ctx.json({ code: 'UNAUTHORIZED' }, 401);\n    return;\n  }\n  await next();\n});",
      },
      {
        heading: 'Your task',
        body: 'The request has no Authorization header. Return HTTP 401 with { code: "UNAUTHORIZED" } and stamp x-guard: "checked" on the response from an outer middleware.',
      },
    ],
    starterCode: `import { createApp } from 'nextrush';

const app = createApp();

app.use(async (ctx, next) => {
  await next();
});

app.get('/api/profile', (ctx) => {
  ctx.json({ user: 'ada' }, 200);
});

export default app;
`,
    solutionCode: `import { createApp } from 'nextrush';

const app = createApp();

app.use(async (ctx, next) => {
  await next();
  ctx.set('x-guard', 'checked');
});

app.use(async (ctx, next) => {
  if (!ctx.get('authorization')) {
    ctx.json({ code: 'UNAUTHORIZED' }, 401);
    return;
  }
  await next();
});

app.get('/api/profile', (ctx) => {
  ctx.json({ user: 'ada' }, 200);
});

export default app;
`,
    checkpoints: [
      {
        id: 'status-401',
        label: 'Short-circuits with HTTP 401',
        hint: 'Check ctx.get("authorization") and return ctx.json({ code: "UNAUTHORIZED" }, 401).',
        expected: '401',
        actual: (res) => String(res.status || 'ERR'),
        check: (res) => res.status === 401,
      },
      {
        id: 'code-unauth',
        label: 'Returns code: "UNAUTHORIZED"',
        hint: 'Include code: "UNAUTHORIZED" in the 401 JSON body.',
        expected: '"UNAUTHORIZED"',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.code ?? null),
        check: (res) => parseJsonObject(res.body)?.code === 'UNAUTHORIZED',
      },
      {
        id: 'outer-unwind',
        label: 'Outer middleware unwinds and sets x-guard: checked',
        hint: 'Keep an outer middleware that calls await next(), then ctx.set("x-guard", "checked").',
        expected: '"checked"',
        actual: (res) => (res.headers['x-guard'] ? JSON.stringify(res.headers['x-guard']) : 'missing'),
        check: (res) => res.headers['x-guard'] === 'checked',
      },
    ],
  },
  {
    slug: 'body-and-validation',
    number: '05',
    title: 'Reading & validating bodies',
    summary: 'Parse JSON safely with ctx.readBody() and validate required fields.',
    duration: '6 min',
    difficulty: 'Intermediate',
    track: 'functional',
    filename: 'src/app.ts',
    docsHref: '/docs/concepts/context',
    whyItMatters: 'Parsing bodies blindly opens you to memory exhaustion and malformed state bugs.',
    visualizerId: 'validation-gate',
    tryThisPrompt: 'Click Playground to edit the JSON body to a valid email and watch it flip to 201.',
    request: {
      method: 'POST',
      path: '/api/signup',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'missing-at-sign' }),
    },
    sections: [
      {
        heading: 'Bounded body reading',
        body: 'In NextRush, read parsed JSON lazily inside handlers with await ctx.readBody<T>(). Validate untrusted input explicitly before writing to storage or returning success.',
        code: "const body = await ctx.readBody<{ email?: string }>();",
      },
      {
        heading: 'Your task',
        body: 'Inspect body?.email. When it is missing or does not contain "@", return HTTP 400 with { code: "INVALID_EMAIL" }.',
      },
    ],
    starterCode: `import { createApp } from 'nextrush';

const app = createApp();

app.post('/api/signup', async (ctx) => {
  const body = await ctx.readBody<{ email?: string }>();
  ctx.json({ signedUp: true, email: body?.email }, 201);
});

export default app;
`,
    solutionCode: `import { createApp } from 'nextrush';

const app = createApp();

app.post('/api/signup', async (ctx) => {
  const body = await ctx.readBody<{ email?: string }>();
  if (!body?.email || !body.email.includes('@')) {
    ctx.json({ code: 'INVALID_EMAIL', message: 'Email must contain @' }, 400);
    return;
  }
  ctx.json({ signedUp: true, email: body.email }, 201);
});

export default app;
`,
    checkpoints: [
      {
        id: 'status-400',
        label: 'Rejects invalid email with HTTP 400',
        hint: 'Check !body?.email || !body.email.includes("@") and return status 400.',
        expected: '400',
        actual: (res) => String(res.status || 'ERR'),
        check: (res) => res.status === 400,
      },
      {
        id: 'code-invalid-email',
        label: 'Returns code: "INVALID_EMAIL"',
        hint: 'Include code: "INVALID_EMAIL" in the 400 JSON payload.',
        expected: '"INVALID_EMAIL"',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.code ?? null),
        check: (res) => parseJsonObject(res.body)?.code === 'INVALID_EMAIL',
      },
    ],
  },
  {
    slug: 'errors-and-ax',
    number: '06',
    title: 'Typed errors & AX envelopes',
    summary: 'Emit nextrush.error.v1 payloads with errorHandler() and actionable fixes.',
    duration: '6 min',
    difficulty: 'Intermediate',
    track: 'functional',
    filename: 'src/app.ts',
    docsHref: '/docs/concepts/errors',
    whyItMatters: 'Raw stack traces leak internals while blank 500s leave developers and agents guessing.',
    visualizerId: 'error-shield',
    tryThisPrompt: 'Open Playground with Errors & AX and toggle Dev vs Prod to watch fix hints redact automatically.',
    request: { method: 'GET', path: '/api/orders/abc', headers: {} },
    sections: [
      {
        heading: 'Errors that teach without leaking',
        body: 'Mount app.use(errorHandler()) once at the top of your app. Throw BadRequestError (or another NextRushError subclass) with code and fix so dev clients and agents get one-shot recovery hints.',
        code: "throw new BadRequestError('Order ID must be numeric.', {\n  code: 'ORDER_ID_INVALID',\n  fix: 'Use digits like /api/orders/42.',\n});",
      },
      {
        heading: 'Your task',
        body: 'Mount errorHandler() and throw BadRequestError with code "ORDER_ID_INVALID" and a fix string when ctx.params.id is not digits.',
      },
    ],
    starterCode: `import { BadRequestError, createApp, errorHandler } from 'nextrush';

const app = createApp();

app.get('/api/orders/:id', (ctx) => {
  ctx.json({ id: ctx.params.id }, 200);
});

export default app;
`,
    solutionCode: `import { BadRequestError, createApp, errorHandler } from 'nextrush';

const app = createApp();
app.use(errorHandler());

app.get('/api/orders/:id', (ctx) => {
  if (!/^\\d+$/.test(ctx.params.id)) {
    throw new BadRequestError('Order ID must be numeric.', {
      code: 'ORDER_ID_INVALID',
      fix: 'Pass a numeric order ID like /api/orders/42.',
    });
  }
  ctx.json({ id: Number(ctx.params.id) }, 200);
});

export default app;
`,
    checkpoints: [
      {
        id: 'status-400',
        label: 'Returns HTTP 400 from BadRequestError',
        hint: 'Call app.use(errorHandler()) before routes and throw BadRequestError.',
        expected: '400',
        actual: (res) => String(res.status || 'ERR'),
        check: (res) => res.status === 400,
      },
      {
        id: 'schema-v1',
        label: 'Emits nextrush.error.v1 schema',
        hint: 'Mount app.use(errorHandler()) so thrown errors serialize to nextrush.error.v1.',
        expected: '"nextrush.error.v1"',
        actual: (res) => JSON.stringify(res.errorEnvelope?.version ?? null),
        check: (res) => res.errorEnvelope?.version === 'nextrush.error.v1',
      },
      {
        id: 'order-code',
        label: 'Includes code ORDER_ID_INVALID and fix hint',
        hint: 'Pass { code: "ORDER_ID_INVALID", fix: "..." } to BadRequestError.',
        expected: 'ORDER_ID_INVALID + fix',
        actual: (res) =>
          res.errorEnvelope?.code
            ? `${res.errorEnvelope.code} (${res.errorEnvelope.fix ? 'with fix' : 'no fix'})`
            : 'none',
        check: (res) =>
          res.errorEnvelope?.code === 'ORDER_ID_INVALID' && Boolean(res.errorEnvelope?.fix),
      },
    ],
  },
  {
    slug: 'security-and-health',
    number: '07',
    title: 'Security & health middleware',
    summary: 'Compose helmet, cors, requestId, rateLimit, and health probes explicitly.',
    duration: '6 min',
    difficulty: 'Intermediate',
    track: 'functional',
    filename: 'src/app.ts',
    docsHref: '/docs/reference/security',
    whyItMatters: 'Stateless APIs stay safe only when headers, CORS origins, and health probes are explicit.',
    visualizerId: 'auth-pipeline',
    tryThisPrompt: 'Open Playground and uncheck the Origin header row to observe CORS response changes.',
    request: {
      method: 'GET',
      path: '/api/ping',
      headers: { origin: 'https://nextrush.dev' },
    },
    sections: [
      {
        heading: 'Explicit middleware composition',
        body: 'For stateless APIs, compose requestId(), helmet(), cors(), and rateLimit({ max, window }). Mount health().middleware to expose /livez and /readyz probes automatically.',
        code: "app.use(requestId());\napp.use(helmet());\napp.use(cors({ origin: ['https://nextrush.dev'] }));\napp.use(health().middleware);",
      },
      {
        heading: 'Your task',
        body: 'Mount helmet() and cors({ origin: ["https://nextrush.dev"] }) so the response carries security headers and access-control-allow-origin.',
      },
    ],
    starterCode: `import { createApp } from 'nextrush';
import { cors } from '@nextrush/cors';
import { health } from '@nextrush/health';
import { helmet } from '@nextrush/helmet';
import { requestId } from '@nextrush/request-id';

const app = createApp();
app.use(requestId());
app.use(health().middleware);

app.get('/api/ping', (ctx) => {
  ctx.json({ ok: true }, 200);
});

export default app;
`,
    solutionCode: `import { createApp } from 'nextrush';
import { cors } from '@nextrush/cors';
import { health } from '@nextrush/health';
import { helmet } from '@nextrush/helmet';
import { requestId } from '@nextrush/request-id';

const app = createApp();
app.use(requestId());
app.use(helmet());
app.use(cors({ origin: ['https://nextrush.dev'] }));
app.use(health().middleware);

app.get('/api/ping', (ctx) => {
  ctx.json({ ok: true }, 200);
});

export default app;
`,
    checkpoints: [
      {
        id: 'status-200',
        label: 'Returns HTTP 200 on GET /api/ping',
        hint: 'Keep the /api/ping handler returning status 200.',
        expected: '200',
        actual: (res) => String(res.status || 'ERR'),
        check: (res) => res.status === 200,
      },
      {
        id: 'cors-header',
        label: 'Sets access-control-allow-origin header',
        hint: 'Mount app.use(cors({ origin: ["https://nextrush.dev"] })).',
        expected: '"https://nextrush.dev"',
        actual: (res) =>
          res.headers['access-control-allow-origin']
            ? JSON.stringify(res.headers['access-control-allow-origin'])
            : 'missing',
        check: (res) => res.headers['access-control-allow-origin'] === 'https://nextrush.dev',
      },
      {
        id: 'helmet-header',
        label: 'Sets x-content-type-options: nosniff from helmet()',
        hint: 'Mount app.use(helmet()) before your routes.',
        expected: '"nosniff"',
        actual: (res) =>
          res.headers['x-content-type-options']
            ? JSON.stringify(res.headers['x-content-type-options'])
            : 'missing',
        check: (res) => res.headers['x-content-type-options'] === 'nosniff',
      },
    ],
  },
  {
    slug: 'class-controller-di',
    number: '08',
    title: 'Class controllers & DI',
    summary: 'Wire controllers and services with static readonly inject and zero reflect-metadata.',
    duration: '7 min',
    difficulty: 'Intermediate',
    track: 'class',
    filename: 'src/greet/greet.controller.ts',
    docsHref: '/docs/concepts/dependency-injection',
    whyItMatters: 'reflect-metadata breaks across edge runtimes and hides missing wiring until runtime.',
    visualizerId: 'di-scope',
    tryThisPrompt: 'Remove GreetingService from providers and hit Run to see the real DI_MISSING_DEPENDENCY fix hint.',
    request: { method: 'GET', path: '/greet/ada', headers: {} },
    sections: [
      {
        heading: 'Zero-reflect-metadata DI',
        body: 'NextRush Class-Based APIs run on every Web-Standard runtime without reflect-metadata. Declare dependencies explicitly with static readonly inject = [Service] as const and register providers via registerControllers().',
        code: 'static readonly inject = [GreetingService] as const;\nconstructor(private readonly service: GreetingService) {}',
      },
      {
        heading: 'Your task',
        body: 'Inject GreetingService into GreetingController and return { message: this.service.format(name), track: "class" } from @Get("/:name").',
      },
    ],
    starterCode: `import { createApp } from 'nextrush';
import {
  Controller,
  Get,
  Injectable,
  Param,
  registerControllers,
} from 'nextrush/class';

@Injectable()
class GreetingService {
  format(name: string) {
    return \`Hello, \${name}!\`;
  }
}

@Controller('/greet')
class GreetingController {
  @Get('/:name')
  sayHello(@Param('name') name: string) {
    return { message: name, track: 'functional' };
  }
}

const app = createApp();
registerControllers(app, [GreetingController], {
  providers: [GreetingService],
});

export default app;
`,
    solutionCode: `import { createApp } from 'nextrush';
import {
  Controller,
  Get,
  Injectable,
  Param,
  registerControllers,
} from 'nextrush/class';

@Injectable()
class GreetingService {
  format(name: string) {
    return \`Hello, \${name}!\`;
  }
}

@Controller('/greet')
class GreetingController {
  static readonly inject = [GreetingService] as const;

  constructor(private readonly service: GreetingService) {}

  @Get('/:name')
  sayHello(@Param('name') name: string) {
    return { message: this.service.format(name), track: 'class' };
  }
}

const app = createApp();
registerControllers(app, [GreetingController], {
  providers: [GreetingService],
});

export default app;
`,
    checkpoints: [
      {
        id: 'status-200',
        label: 'Returns HTTP 200 on GET /greet/ada',
        hint: 'Ensure GreetingController is registered with providers: [GreetingService].',
        expected: '200',
        actual: (res) => String(res.status || 'ERR'),
        check: (res) => res.status === 200,
      },
      {
        id: 'di-message',
        label: 'Uses GreetingService to return "Hello, ada!"',
        hint: 'Add static readonly inject = [GreetingService] as const and call this.service.format(name).',
        expected: '"Hello, ada!"',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.message ?? null),
        check: (res) => parseJsonObject(res.body)?.message === 'Hello, ada!',
      },
      {
        id: 'track-class',
        label: 'Returns track: "class"',
        hint: 'Set track: "class" in the controller return value.',
        expected: '"class"',
        actual: (res) => JSON.stringify(parseJsonObject(res.body)?.track ?? null),
        check: (res) => parseJsonObject(res.body)?.track === 'class',
      },
    ],
  },
];

export function getTutorialChapter(slug: string): TutorialChapter | undefined {
  return TUTORIAL_CHAPTERS.find((chapter) => chapter.slug === slug);
}

export function getChapterStorageKey(slug: string): string {
  return `nextrush:tutorial:v1:${slug}`;
}

export function getCompletedChaptersKey(): string {
  return 'nextrush:tutorial:v1:completed';
}
