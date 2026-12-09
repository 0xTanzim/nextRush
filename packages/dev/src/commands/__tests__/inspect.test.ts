import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseInspectArgs, runInspect } from '../inspect.js';

describe('nextrush inspect CLI', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('parses CLI flags accurately', () => {
    expect(parseInspectArgs(['app.mjs', '--json', '--strict'])).toEqual({
      entry: 'app.mjs',
      json: true,
      mermaid: false,
      check: true,
      strict: true,
    });
    expect(parseInspectArgs(['--mermaid'])).toEqual({
      entry: undefined,
      json: false,
      mermaid: true,
      check: false,
      strict: false,
    });
  });

  it('runs inspection in JSON, text, and Mermaid modes and enforces --strict exit code', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nr-inspect-'));
    dirs.push(dir);

    const warnEntry = join(dir, 'warn-app.mjs');
    writeFileSync(
      warnEntry,
      `export const registered = {
        inspect() {
          return {
            requestSlotCount: 1,
            hasLifecycleHooks: false,
            hasRequestDisposers: false,
            modules: [{ name: 'AppMod', global: false, imports: [], providers: ['Svc'], exports: [], controllers: ['Ctrl'] }],
            providers: [{ token: 'Svc', declaredScope: 'singleton', effectiveScope: 'request', bubbled: true, bubbledFrom: 'Req', dependencies: ['Req'], hasInit: false, hasShutdown: false, hasRequestEnd: false }],
            routes: [{ method: 'GET', path: '/users', controller: 'Ctrl', handler: 'list', module: 'AppMod', effectiveScope: 'request', allocationPlan: 'compact', localSlotCount: 1, hasRequestDisposers: false, guardCount: 0, interceptorCount: 0, filterCount: 0, hasValidation: false, metadataKeys: [] }],
            checks: [{ id: 'NR_CHECK_SCOPE_BUBBLED', severity: 'warning', target: 'Svc', message: 'bubbled', fix: 'use cls' }],
          };
        },
      };`,
    );

    const outJson: string[] = [];
    const codeWarn = await runInspect(
      { entry: warnEntry, json: true, mermaid: false, check: true, strict: true },
      (s) => outJson.push(s),
    );
    expect(codeWarn).toBe(1);
    const parsed = JSON.parse(outJson.join('\n'));
    expect(parsed.routes[0].path).toBe('/users');
    expect(parsed.checks[0].id).toBe('NR_CHECK_SCOPE_BUBBLED');

    const outMermaid: string[] = [];
    const codeMermaid = await runInspect(
      { entry: warnEntry, json: false, mermaid: true, check: false, strict: false },
      (s) => outMermaid.push(s),
    );
    expect(codeMermaid).toBe(0);
    expect(outMermaid.join('\n')).toContain('flowchart TD');
    expect(outMermaid.join('\n')).toContain('GET /users');
  });

  it('auto-bootstraps and inspects a bare exported @Module class and shuts it down cleanly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nr-inspect-mod-'));
    dirs.push(dir);
    mkdirSync(join(dir, 'node_modules', '@nextrush'), { recursive: true });
    symlinkSync(resolve(process.cwd(), '../class'), join(dir, 'node_modules', '@nextrush', 'class'));
    symlinkSync(resolve(process.cwd(), '../core'), join(dir, 'node_modules', '@nextrush', 'core'));

    const modEntry = join(dir, 'app-module.mjs');
    writeFileSync(
      modEntry,
      `import { Module, Service, defineController } from '@nextrush/class';

      class HealthService {
        check() { return { ok: true }; }
      }
      Service()(HealthService);

      class HealthController {
        static inject = [HealthService];
        constructor(health) { this.health = health; }
        ping() { return this.health.check(); }
      }
      defineController({
        target: HealthController,
        prefix: '/health',
        routes: [{ method: 'GET', path: '/', handler: 'ping' }],
      });

      export class AppModule {}
      Module({
        providers: [HealthService],
        controllers: [HealthController],
      })(AppModule);
      `,
    );

    const outJson: string[] = [];
    const code = await runInspect(
      { entry: modEntry, json: true, mermaid: false, check: true, strict: true },
      (s) => outJson.push(s),
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(outJson.join('\n'));
    expect(parsed.modules[0].name).toBe('AppModule');
    expect(parsed.routes[0]).toMatchObject({
      method: 'GET',
      path: '/health',
      controller: 'HealthController',
      handler: 'ping',
      allocationPlan: 'none',
    });
    expect(parsed.checks).toEqual([]);
  });
});
