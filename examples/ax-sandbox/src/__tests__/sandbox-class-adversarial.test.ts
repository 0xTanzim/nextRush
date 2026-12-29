import { describe, expect, it } from 'vitest';
import { createApp } from 'nextrush';
import { testRequest } from '@nextrush/testing';
import {
  CircularDependencyError,
  ClassError,
  DependencyResolutionError,
  DuplicateRouteError,
  Module,
  ModuleVisibilityError,
  Service,
  defineController,
  delay,
  registerControllers,
  registerModule,
  registerModuleAsync,
} from 'nextrush/class';
import { AuditModule, AuditStore, InternalAuditSecret } from '../modules/audit.module.js';
import { RootSandboxModule } from '../modules/root.module.js';

describe('ax-sandbox: adversarial class-based DI & module registration tests', () => {
  it('retains the exact Core Application instance on RegisteredApplication without cloning', async () => {
    const app = createApp();
    const reg = await registerModuleAsync(app, RootSandboxModule);
    try {
      expect(reg.application).toBe(app);
      const res = await testRequest(reg.application, '/api/v1/orders');
      expect(res.status).toBe(200);
    } finally {
      await reg.shutdown();
    }
  });

  it('enforces module visibility by blocking private provider smuggling across modules', () => {
    class SmugglingController {
      static inject = [InternalAuditSecret] as const;
      constructor(readonly leaked: InternalAuditSecret) {}
      read() {
        return { secret: this.leaked.secret };
      }
    }
    defineController({
      target: SmugglingController,
      prefix: '/smuggle',
      routes: [{ method: 'GET', path: '/', handler: 'read' }],
    });

    class SmugglingModule {}
    Module({
      imports: [AuditModule],
      controllers: [SmugglingController],
    })(SmugglingModule);

    const app = createApp();
    expect(() => registerModule(app, SmugglingModule)).toThrow(ModuleVisibilityError);
  });

  it('rejects missing providers at boot instead of failing silently at request time', () => {
    class UnregisteredRepo {
      readonly tag = 'missing';
    }
    class BrokenController {
      static inject = [UnregisteredRepo] as const;
      constructor(readonly repo: UnregisteredRepo) {}
      index() {
        return this.repo.tag;
      }
    }
    defineController({
      target: BrokenController,
      prefix: '/broken',
      routes: [{ method: 'GET', path: '/', handler: 'index' }],
    });
    class BrokenModule {}
    Module({ controllers: [BrokenController] })(BrokenModule);

    const app = createApp();
    expect(() => registerModule(app, BrokenModule)).toThrow(DependencyResolutionError);
  });

  it('detects 3-node circular dependencies and supports breaking cycles with delay()', () => {
    class NodeA {
      static inject: readonly unknown[] = [];
      constructor(readonly b: unknown) {}
    }
    class NodeB {
      static inject: readonly unknown[] = [];
      constructor(readonly c: unknown) {}
    }
    class NodeC {
      static inject: readonly unknown[] = [];
      constructor(readonly a: unknown) {}
    }
    NodeA.inject = [NodeB];
    NodeB.inject = [NodeC];
    NodeC.inject = [NodeA];
    Service()(NodeA);
    Service()(NodeB);
    Service()(NodeC);

    class CycleModule {}
    Module({ providers: [NodeA, NodeB, NodeC] })(CycleModule);

    expect(() => registerModule(createApp(), CycleModule)).toThrow(CircularDependencyError);

    class SafeA {
      static inject: readonly unknown[] = [];
      readonly name = 'A';
      constructor(readonly b: SafeB) {}
    }
    class SafeB {
      static inject: readonly unknown[] = [];
      readonly name = 'B';
      constructor(readonly a: SafeA) {}
    }
    SafeA.inject = [delay(() => SafeB)];
    SafeB.inject = [SafeA];
    Service()(SafeA);
    Service()(SafeB);

    class SafeCycleModule {}
    Module({ providers: [SafeA, SafeB] })(SafeCycleModule);

    const reg = registerModule(createApp(), SafeCycleModule);
    const a = reg.compiled.getSingleton(SafeA);
    expect(a.name).toBe('A');
    expect(a.b.name).toBe('B');
    expect(a.b.a).toBe(a);
  });

  it('rejects duplicate routes across controllers with DuplicateRouteError', () => {
    class FirstCtrl {
      hit() {
        return { from: 1 };
      }
    }
    class SecondCtrl {
      hit() {
        return { from: 2 };
      }
    }
    defineController({ target: FirstCtrl, prefix: '/dup', routes: [{ method: 'GET', path: '/item', handler: 'hit' }] });
    defineController({ target: SecondCtrl, prefix: '/dup', routes: [{ method: 'GET', path: '/item', handler: 'hit' }] });

    class DupModule {}
    Module({ controllers: [FirstCtrl, SecondCtrl] })(DupModule);

    expect(() => registerModule(createApp(), DupModule)).toThrow(DuplicateRouteError);
  });

  it('rejects invalid registerControllers arguments with branded ClassError', () => {
    const app = createApp();
    expect(() => registerControllers(app, { root: RootSandboxModule } as unknown as [])).toThrow(ClassError);
  });

  it('runs onInit and onShutdown hooks deterministically and tolerates repeated shutdown calls', async () => {
    const app = createApp();
    const reg = await registerModuleAsync(app, RootSandboxModule);
    const store = reg.compiled.getSingleton(AuditStore);

    expect(store.initCount).toBe(0);
    await reg.init();
    expect(store.initCount).toBe(1);

    const errs1 = await reg.shutdown();
    expect(errs1).toEqual([]);
    expect(store.shutdownCount).toBe(1);

    const errs2 = await reg.shutdown();
    expect(errs2).toEqual([]);
  });
});
