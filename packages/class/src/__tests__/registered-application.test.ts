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
  it('keeps the module routes registered on that same application instance', async () => {
    const { app, routes } = createRecordingApp();

    const registered = await registerModuleAsync(app, AppModule);

    expect(registered.application).toBe(app);
    expect([...routes.keys()]).toContain('GET /health');
  });

  it('accepts container without compile() at runtime and preserves concrete app type', async () => {
    const routes = new Map<string, RouteHandler>();
    const coreLikeApp: AppLike & { customProbe(): string } = {
      container: {
        register: () => undefined,
        resolve: () => undefined as never,
        resolveAsync: async () => undefined as never,
        bootstrap: async () => undefined,
        resolveAll: () => [],
        isRegistered: () => false,
        clearInstances: () => undefined,
        reset: () => undefined,
        createChild() {
          return this;
        },
      } as unknown as NonNullable<AppLike['container']>,
      route(method: string, path: string, handler: RouteHandler) {
        routes.set(`${method} ${path}`, handler);
      },
      customProbe(): string {
        return 'typed-app';
      },
    };

    const registered = await registerModuleAsync(coreLikeApp, AppModule);
    expect(registered.application.customProbe()).toBe('typed-app');
    expect([...routes.keys()]).toContain('GET /health');
  });

  it('assigns deterministic per-app lifecycle extension names across separate app instances', async () => {
    class HookService {
      initialized = false;
      onInit() {
        this.initialized = true;
      }
    }
    class HookController {
      ping() {
        return { ok: true };
      }
    }
    defineController({
      target: HookController,
      prefix: '/hook',
      routes: [{ method: 'GET', path: '/', handler: 'ping' }],
    });
    class HookModule {
      readonly kind = 'hook';
    }
    Module({ providers: [HookService], controllers: [HookController] })(HookModule);

    const extNamesA: string[] = [];
    const extNamesB: string[] = [];
    const appA: AppLike = {
      route: () => undefined,
      extend(ext) {
        extNamesA.push(ext.name);
      },
    };
    const appB: AppLike = {
      route: () => undefined,
      extend(ext) {
        extNamesB.push(ext.name);
      },
    };

    const regA = await registerModuleAsync(appA, HookModule);
    const regB = await registerModuleAsync(appB, HookModule);
    expect(extNamesA).toEqual(['nextrush:class-lifecycle#1']);
    expect(extNamesB).toEqual(['nextrush:class-lifecycle#1']);
    await regA.shutdown();
    await regB.shutdown();
  });
});
