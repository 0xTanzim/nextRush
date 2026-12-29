import {
  createApp,
  createRouter,
  errorHandler,
  NextRushError,
  type Application,
} from 'nextrush';
import { bodyParser } from '@nextrush/body-parser';
import { registerModuleAsync, type RegisteredApplication } from 'nextrush/class';
import { observe, type ObserveHandle } from '@nextrush/observe';
import { ndjson, sse } from '@nextrush/stream';
import { validate } from '@nextrush/validation';
import { requestTraceMiddleware, requireAdmin, requireAuth } from './middleware.js';
import { AuditStore } from './modules/audit.module.js';
import { RootSandboxModule } from './modules/root.module.js';
import { CreateTaskSchema, type CreateTaskInput } from './schemas.js';

export { RootSandboxModule };

export interface SandboxAppOptions {
  readonly environment?: 'development' | 'production';
  readonly enableTelemetry?: boolean;
}

export interface SandboxRuntime {
  readonly app: Application;
  readonly registered: RegisteredApplication;
  readonly auditStore: AuditStore;
  readonly observeHandle?: ObserveHandle;
}

export async function createSandboxApp(options: SandboxAppOptions = {}): Promise<SandboxRuntime> {
  const environment = options.environment ?? 'development';
  const observeHandle =
    options.enableTelemetry === true
      ? observe({
          service: 'ax-sandbox',
          environment,
          sample: 1,
          endpoints: 'dev',
        })
      : undefined;

  const app = createApp({
    env: environment,
    ...(observeHandle !== undefined ? { telemetry: observeHandle.telemetry } : {}),
  });

  app.use(errorHandler({ isProduction: environment === 'production', logger: () => undefined }));
  app.use(bodyParser());
  app.use(requestTraceMiddleware);

  const rootRouter = createRouter();
  rootRouter.get('/health', (ctx) => ctx.json({ ok: true, service: 'ax-sandbox', environment }));

  const v1 = createRouter();

  v1.get('/events', async (ctx) => {
    await sse(ctx, async (writer) => {
      await writer.write({ id: '1', event: 'order', data: JSON.stringify({ step: 'created' }) });
      await writer.write({ id: '2', event: 'order', data: JSON.stringify({ step: 'paid' }) });
    });
  });

  v1.get('/stream/items', async (ctx) => {
    await ndjson(ctx, async (nd) => {
      await nd.write({ index: 1, label: 'alpha' });
      await nd.write({ index: 2, label: 'beta' });
      await nd.write({ index: 3, label: 'gamma' });
    });
  });

  v1.post('/tasks', validate({ body: CreateTaskSchema }), (ctx) => {
    const body = ctx.state.validated
      ? (ctx.state.validated as { body: CreateTaskInput }).body
      : (ctx.body as CreateTaskInput);
    return ctx.json({ created: true, task: body }, 201);
  });

  v1.get('/boom', () => {
    throw new NextRushError('Upstream primary database connection refused on 10.0.0.42:5432', {
      code: 'SANDBOX_DB_DOWN',
      status: 500,
      expose: false,
      details: { host: '10.0.0.42' },
    });
  });

  v1.group('/admin', [requireAuth, requireAdmin], (admin) => {
    admin.get('/metrics', (ctx) => {
      return ctx.json({
        principal: ctx.state.principal,
        stages: ctx.state.stages,
        ok: true,
      });
    });

    admin.post('/purge', (ctx) => {
      return ctx.json({ purged: true, principal: ctx.state.principal });
    });
  });

  const apiRouter = createRouter();
  apiRouter.mount('/v1', v1);

  app.route('/', rootRouter);
  app.route('/api', apiRouter);

  const registered = await registerModuleAsync(app, RootSandboxModule);
  await registered.init();

  const auditStore = registered.compiled.getSingleton(AuditStore);

  return {
    app,
    registered,
    auditStore,
    ...(observeHandle !== undefined ? { observeHandle } : {}),
  };
}

const defaultSandbox = await createSandboxApp();
export const app: Application = defaultSandbox.app;
export const registered: RegisteredApplication = defaultSandbox.registered;
