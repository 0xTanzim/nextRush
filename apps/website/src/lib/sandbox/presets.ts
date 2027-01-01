import type { SandboxProject, SandboxRequest, SandboxTrack } from './contracts';

export interface PlaygroundPreset {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly track: SandboxTrack;
  readonly filename: string;
  readonly code: string;
  readonly request: SandboxRequest;
}

export const PLAYGROUND_PRESETS: readonly PlaygroundPreset[] = [
  {
    id: 'hello-functional',
    title: 'Hello World',
    description: 'Create an app, mount a router, and return typed JSON.',
    track: 'functional',
    filename: 'src/app.ts',
    request: { method: 'GET', path: '/api/hello', headers: {} },
    code: `import { createApp, createRouter } from 'nextrush';

const app = createApp();
const api = createRouter();

api.get('/hello', (ctx) => {
  ctx.json({
    message: 'Hello from NextRush!',
    track: 'functional',
    runtime: 'browser-sandbox',
  }, 200);
});

app.route('/api', api);

export default app;
`,
  },
  {
    id: 'routing-params',
    title: 'Routing & :id<int>',
    description: 'Typed segment constraints inside the Segment Trie.',
    track: 'functional',
    filename: 'src/routes/users.ts',
    request: { method: 'GET', path: '/users/42', headers: {} },
    code: `import { createApp, createRouter } from 'nextrush';

const app = createApp();
const users = createRouter();

users.get('/', (ctx) => {
  ctx.json([
    { id: 1, name: 'Ada' },
    { id: 42, name: 'Grace' },
  ]);
});

users.get('/:id<int>', (ctx) => {
  const id = Number(ctx.params.id);
  ctx.json({ id, matched: 'users/:id<int>' }, 200);
});

app.route('/users', users);

export default app;
`,
  },
  {
    id: 'middleware-onion',
    title: 'Middleware & 401',
    description: 'Remove the Authorization header to trigger a 401 short-circuit.',
    track: 'functional',
    filename: 'src/app.ts',
    request: {
      method: 'GET',
      path: '/api/profile',
      headers: { authorization: 'Bearer demo-token' },
    },
    code: `import { createApp } from 'nextrush';

const app = createApp();

app.use(async (ctx, next) => {
  const started = performance.now();
  await next();
  const ms = (performance.now() - started).toFixed(2);
  ctx.set('x-response-ms', ms);
});

app.use(async (ctx, next) => {
  if (!ctx.get('authorization')) {
    ctx.json({
      schema: 'nextrush.error.v1',
      code: 'UNAUTHORIZED',
      message: 'Missing Authorization header.',
      fix: 'Add header: Authorization: Bearer demo-token',
    }, 401);
    return;
  }
  await next();
});

app.get('/api/profile', (ctx) => {
  ctx.json({ user: 'ada', role: 'architect' }, 200);
});

export default app;
`,
  },
  {
    id: 'security-cors',
    title: 'Security & Health',
    description: 'Compose helmet, cors, requestId, rateLimit, and health probes.',
    track: 'functional',
    filename: 'src/app.ts',
    request: {
      method: 'GET',
      path: '/api/status',
      headers: { origin: 'https://nextrush.dev' },
    },
    code: `import { createApp } from 'nextrush';
import { cors } from '@nextrush/cors';
import { health } from '@nextrush/health';
import { helmet } from '@nextrush/helmet';
import { rateLimit } from '@nextrush/rate-limit';
import { requestId } from '@nextrush/request-id';

const app = createApp();

app.use(requestId());
app.use(helmet());
app.use(cors({ origin: ['https://nextrush.dev'] }));
app.use(rateLimit({ max: 60, window: '1m' }));
app.use(health().middleware);

app.get('/api/status', (ctx) => {
  ctx.json({
    ok: true,
    requestId: ctx.state.requestId ?? null,
    security: ['helmet', 'cors', 'rateLimit'],
  }, 200);
});

export default app;
`,
  },
  {
    id: 'error-envelope',
    title: 'Errors & AX (Dev/Prod)',
    description: 'Toggle Dev vs Prod in the Error tab to inspect redaction.',
    track: 'functional',
    filename: 'src/app.ts',
    request: {
      method: 'POST',
      path: '/api/users',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }, null, 2),
    },
    code: `import { BadRequestError, createApp, errorHandler } from 'nextrush';

const app = createApp();
app.use(errorHandler());

app.post('/api/users', async (ctx) => {
  const payload = await ctx.readBody<{ email?: string }>();
  if (!payload?.email || !payload.email.includes('@')) {
    throw new BadRequestError('Invalid email address.', {
      code: 'USER_INVALID_EMAIL',
      fix: 'Provide a JSON body like { "email": "ada@nextrush.dev" }.',
      hint: 'Emails must include an @ domain separator.',
    });
  }
  ctx.json({ created: true, email: payload.email }, 201);
});

export default app;
`,
  },
  {
    id: 'class-controller',
    title: 'Class Controller & DI',
    description: 'Zero-reflect-metadata DI using static readonly inject.',
    track: 'class',
    filename: 'src/greetings/greetings.controller.ts',
    request: { method: 'GET', path: '/greet/ada', headers: {} },
    code: `import { createApp } from 'nextrush';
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
    return \`Hello, \${name}! Powered by NextRush Class/DI.\`;
  }
}

@Controller('/greet')
class GreetingController {
  static readonly inject = [GreetingService] as const;

  constructor(private readonly greetings: GreetingService) {}

  @Get('/:name')
  sayHello(@Param('name') name: string) {
    return {
      message: this.greetings.format(name),
      track: 'class',
    };
  }
}

const app = createApp();
registerControllers(app, [GreetingController], {
  providers: [GreetingService],
});

export default app;
`,
  },
];

export function presetToProject(preset: PlaygroundPreset): SandboxProject {
  return {
    version: 1,
    track: preset.track,
    entry: preset.filename,
    files: { [preset.filename]: preset.code },
    request: {
      method: preset.request.method,
      path: preset.request.path,
      headers: { ...preset.request.headers },
      ...(preset.request.body !== undefined ? { body: preset.request.body } : {}),
    },
  };
}
