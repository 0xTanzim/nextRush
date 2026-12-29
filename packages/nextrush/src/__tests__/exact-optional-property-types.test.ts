import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const TSC_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsc');

describe('exactOptionalPropertyTypes consumer compatibility', () => {
  it('typechecks registerModule, registerModuleAsync, registerControllers, compileRoute, and @Controller({ path: undefined }) against createApp()', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nextrush-eopt-'));
    try {
      const reproPath = path.join(dir, 'repro.ts');
      const tsconfigPath = path.join(dir, 'tsconfig.json');

      writeFileSync(
        reproPath,
        [
          "import { createApp } from 'nextrush';",
          "import {",
          "  Controller,",
          "  Get,",
          "  Module,",
          "  compileRoute,",
          "  createContainer,",
          "  registerControllers,",
          "  registerModule,",
          "  registerModuleAsync,",
          "  type AppLike,",
          "} from 'nextrush/class';",
          "",
          "@Controller({ path: undefined })",
          "class RootController {",
          "  @Get('/health')",
          "  health() {",
          "    return { ok: true };",
          "  }",
          "}",
          "",
          "@Module({ controllers: [RootController] })",
          "class ProbeModule {}",
          "",
          "export async function probe() {",
          "  const app = createApp();",
          "  const asAppLike: AppLike = app;",
          "  void asAppLike;",
          "  registerModule(app, ProbeModule);",
          "  await registerModuleAsync(app, ProbeModule);",
          "  const container = createContainer();",
          "  const compiled = await container.compile();",
          "  registerControllers(app, [RootController], { container });",
          "  compileRoute({",
          "    controllerMeta: { prefix: '/', target: RootController, middlewares: [], guards: [], interceptors: [], filters: [] } as never,",
          "    route: {} as never,",
          "    compiled,",
          "    appGuards: [],",
          "    appInterceptors: [],",
          "    appMiddlewares: [],",
          "    appFilters: [],",
          "    globalPrefix: '',",
          "    moduleName: undefined,",
          "    telemetryObserver: undefined,",
          "    isCompilableHost: undefined,",
          "  });",
          "}",
        ].join('\n'),
      );

      writeFileSync(
        tsconfigPath,
        JSON.stringify(
          {
            compilerOptions: {
              target: 'ES2025',
              module: 'ESNext',
              moduleResolution: 'bundler',
              lib: ['ES2025', 'DOM'],
              strict: true,
              exactOptionalPropertyTypes: true,
              experimentalDecorators: true,
              skipLibCheck: true,
              noEmit: true,
              paths: {
                nextrush: [path.join(REPO_ROOT, 'packages/nextrush/dist/index.d.ts')],
                'nextrush/class': [path.join(REPO_ROOT, 'packages/nextrush/dist/class.d.ts')],
              },
            },
            include: [reproPath],
          },
          null,
          2,
        ),
      );

      const res = spawnSync(TSC_BIN, ['--noEmit', '-p', tsconfigPath], {
        encoding: 'utf8',
      });
      const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
      expect(res.status, output).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
