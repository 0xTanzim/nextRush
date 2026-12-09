import type { ProjectOptions } from '../types.js';

export function generateTsconfig(options: ProjectOptions): string {
  const needsDecorators = options.style === 'class-based' || options.style === 'full';
  // capability-exempt: scaffolding tool emits runtime-specific project files from user choice
  const isDeno = options.runtime === 'deno';

  const config: Record<string, unknown> = {
    compilerOptions: {
      target: 'ES2025',
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      strict: true,
      esModuleInterop: true,
      skipLibCheck: true,
      forceConsistentCasingInFileNames: true,
      resolveJsonModule: true,
      isolatedModules: true,
      verbatimModuleSyntax: true,
      ...(isDeno ? {} : { types: ['node'] }),
      sourceMap: true,
      outDir: './dist',
      rootDir: './src',
      declaration: false,
      declarationMap: false,
      ...(needsDecorators
        ? {
            experimentalDecorators: true,
          }
        : {}),
    },
    include: ['src'],
    exclude: ['dist', 'node_modules'],
  };

  return JSON.stringify(config, null, 2) + '\n';
}

export function generateDenoJson(options: ProjectOptions): string {
  const needsDecorators = options.style === 'class-based' || options.style === 'full';
  const compilerOptions: Record<string, unknown> = {
    strict: true,
    isolatedModules: true,
    verbatimModuleSyntax: true,
    lib: ['deno.window', 'deno.ns', 'deno.unstable'],
    ...(needsDecorators
      ? {
          experimentalDecorators: true,
        }
      : {}),
  };
  const config: Record<string, unknown> = {
    compilerOptions,
    unstable: ['sloppy-imports'],
    nodeModulesDir: 'auto',
  };
  return JSON.stringify(config, null, 2) + '\n';
}

