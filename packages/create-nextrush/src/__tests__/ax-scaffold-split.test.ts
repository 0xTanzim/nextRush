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
});
