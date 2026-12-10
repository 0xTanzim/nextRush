import { describe, expect, it } from 'vitest';

import { generateProject } from '../generator.js';
import type { ProjectOptions, Runtime, Style } from '../types.js';
import { seedAllPackageVersions } from './test-helpers.js';

const STYLES: readonly Style[] = ['functional', 'class-based', 'full'];
const RUNTIMES: readonly Runtime[] = ['node', 'bun', 'deno'];
const AGENTS_MAX_LINES = 45;

function createOptions(overrides: Partial<ProjectOptions>): ProjectOptions {
  return {
    name: 'split-app',
    directory: './split-app',
    style: 'functional',
    runtime: 'node',
    middleware: 'minimal',
    packageManager: 'npm',
    git: false,
    install: false,
    ...overrides,
  };
}

function generate(style: Style, runtime: Runtime): Map<string, string> {
  seedAllPackageVersions('^0.0.0');
  return generateProject(createOptions({ style, runtime }));
}

function requireFile(files: Map<string, string>, path: string): string {
  const content = files.get(path);
  if (content === undefined) throw new Error(`expected generated file ${path}`);
  return content;
}

describe('scaffold splits side-effect-free src/app.ts from the src/index.ts server entry', () => {
  for (const style of STYLES) {
    for (const runtime of RUNTIMES) {
      describe(`${style} / ${runtime}`, () => {
        it('emits src/app.ts as the application graph export', () => {
          const app = requireFile(generate(style, runtime), 'src/app.ts');
          expect(app).toContain('export const app = createApp({ router, env: config.nodeEnv });');
        });

        it('keeps src/app.ts free of server start, env loading, and adapter imports', () => {
          const app = requireFile(generate(style, runtime), 'src/app.ts');
          expect(app).not.toMatch(/\bserve\(/);
          expect(app).not.toMatch(/\blisten\(/);
          expect(app).not.toMatch(/^await /m);
          expect(app).not.toContain('dotenv');
          expect(app).not.toContain('@nextrush/adapter-');
          expect(app).not.toMatch(/process\.|Deno\./);
        });

        it('makes src/index.ts the only process entry that calls serve(app)', () => {
          const files = generate(style, runtime);
          const entry = requireFile(files, 'src/index.ts');
          expect(entry).toContain("import { app } from './app.js';");
          expect(entry).toContain('await serve(app, { port: config.port, host: config.host });');
          expect(entry).not.toContain('createApp');
          expect(entry).not.toContain('createRouter');
        });

        it('keeps src/index.ts free of routing and middleware wiring', () => {
          const entry = requireFile(generate(style, runtime), 'src/index.ts');
          expect(entry).not.toMatch(/\bapp\.(use|route|get|post)\(/);
          expect(entry).not.toContain('registerModule');
        });

        it('emits a lean CLI-optional AGENTS.md that stays under the line budget', () => {
          const agents = requireFile(generate(style, runtime), 'AGENTS.md');
          const lineCount = agents.trimEnd().split('\n').length;
          expect(lineCount).toBeLessThan(AGENTS_MAX_LINES);
        });

        it('documents layout and verification using package scripts only', () => {
          const agents = requireFile(generate(style, runtime), 'AGENTS.md');
          expect(agents).toContain('src/app.ts');
          expect(agents).toContain('src/index.ts');
          expect(agents).toContain('src/config/index.ts');
          expect(agents).toContain('npm test');
          expect(agents).not.toMatch(/npx nextrush|npm i -g|global install/);
        });
      });
    }
  }

  it('routes the dotenv side effect only through src/index.ts for node and bun', () => {
    for (const style of STYLES) {
      for (const runtime of ['node', 'bun'] as const) {
        const files = generate(style, runtime);
        expect(requireFile(files, 'src/index.ts')).toContain("import 'dotenv/config';");
        expect(requireFile(files, 'src/app.ts')).not.toContain("import 'dotenv/config';");
      }
    }
  });

  it('imports serve from the runtime adapter for bun and deno, and from nextrush for node', () => {
    for (const style of STYLES) {
      expect(requireFile(generate(style, 'node'), 'src/index.ts')).toContain("import { serve } from 'nextrush';");
      expect(requireFile(generate(style, 'bun'), 'src/index.ts')).toContain(
        "import { serve } from '@nextrush/adapter-bun';",
      );
      expect(requireFile(generate(style, 'deno'), 'src/index.ts')).toContain(
        "import { serve } from '@nextrush/adapter-deno';",
      );
    }
  });

  it('keeps feature wiring in src/app.ts for the functional and class-based styles', () => {
    const functional = requireFile(generate('functional', 'node'), 'src/app.ts');
    expect(functional).toContain("app.route('/todos', todosRouter);");

    const classBased = requireFile(generate('class-based', 'node'), 'src/app.ts');
    expect(classBased).toContain("import { registerModule } from 'nextrush/class';");
    expect(classBased).toContain("registerModule(app, AppModule, { prefix: '/api' });");

    const full = requireFile(generate('full', 'node'), 'src/app.ts');
    expect(full).toContain("registerModule(app, AppModule, { prefix: '/api' });");
    expect(full).toContain("app.route('/health', healthRouter);");
  });
});
