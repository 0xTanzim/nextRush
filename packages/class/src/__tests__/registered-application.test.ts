import { describe, expect, it } from 'vitest';
import { Module, defineController, registerModuleAsync, type AppLike, type RouteHandler } from '../index.js';

class HealthController {
  ping() {
    return { ok: true };
  }
}

defineController({
  target: HealthController,
  prefix: '/health',
  routes: [{ method: 'GET', path: '/', handler: 'ping' }],
});

class AppModule {
  readonly name = "app";
}
Module({ controllers: [HealthController] })(AppModule);

function createRecordingApp(): { app: AppLike; routes: Map<string, RouteHandler> } {
  const routes = new Map<string, RouteHandler>();
  const app: AppLike = {
    route(method: string, path: string, handler: RouteHandler) {
      routes.set(`${method} ${path}`, handler);
    },
  };
  return { app, routes };
}

describe('RegisteredApplication.application', () => {
  it('is the exact application instance passed to registerModuleAsync', async () => {
    const { app } = createRecordingApp();

    const registered = await registerModuleAsync(app, AppModule);

    expect(registered.application).toBe(app);
  });

  it('keeps the module routes registered on that same application instance', async () => {
    const { app, routes } = createRecordingApp();

    const registered = await registerModuleAsync(app, AppModule);

    expect(registered.application).toBe(app);
    expect([...routes.keys()]).toContain('GET /health');
  });
});
