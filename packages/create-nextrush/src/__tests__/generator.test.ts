import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { CliInputError, parseArgs } from '../cli.js';
import { generateProject } from '../generator.js';
import type { FileMap, MiddlewarePreset, PackageManager, ProjectOptions, Runtime, Style } from '../types.js';
import { deriveProjectName, isDirectoryEmpty, toPackageName, validateProjectName } from '../utils.js';
import { seedAllPackageVersions } from './test-helpers.js';

beforeEach(() => {
  seedAllPackageVersions('^3.0.5');
});

const STYLES: readonly Style[] = ['functional', 'class-based', 'full'];
const RUNTIMES: readonly Runtime[] = ['node', 'bun', 'deno'];
const MIDDLEWARES: readonly MiddlewarePreset[] = ['minimal', 'api', 'full'];
const PACKAGE_MANAGERS: readonly PackageManager[] = ['pnpm', 'npm', 'yarn', 'bun'];

function createOptions(overrides: Partial<ProjectOptions> = {}): ProjectOptions {
  return {
    name: 'test-app', directory: './test-app', style: 'functional', runtime: 'node',
    middleware: 'minimal', packageManager: 'pnpm', git: true, install: true, ...overrides,
  };
}

function sortedKeys(files: FileMap): string[] {
  return [...files.keys()].sort();
}

interface PkgShape {
  name: string; version: string; private: boolean; type: string;
  engines?: { node: string }; packageManager?: string;
  scripts: Record<string, string>; dependencies: Record<string, string>; devDependencies: Record<string, string>;
}

function parsePkg(files: FileMap): PkgShape {
  return JSON.parse(files.get('package.json')!) as PkgShape;
}

function parseJson(files: FileMap, path: string): unknown {
  return JSON.parse(files.get(path)!);
}

const SCRIPTS_BY_RUNTIME: Record<Runtime, Record<string, string>> = {
  node: { dev: 'nextrush dev', build: 'nextrush build', start: 'node dist/index.js', test: 'vitest run', lint: 'oxlint --deny-warnings' },
  bun: { dev: 'bun nextrush dev', build: 'bun nextrush build', start: 'bun dist/index.js', test: 'vitest run', lint: 'oxlint --deny-warnings' },
  deno: {
    dev: 'deno run --allow-net --allow-read --allow-write --allow-env --allow-run --allow-sys --unstable-sloppy-imports npm:nextrush dev',
    build: 'deno run --allow-net --allow-read --allow-write --allow-env --allow-run --allow-sys --unstable-sloppy-imports npm:nextrush build',
    start: 'deno run --allow-net --allow-read --allow-env --env-file=.env dist/index.js',
    test: 'vitest run', lint: 'oxlint --deny-warnings',
  },
};

const MIDDLEWARE_DEPS: Record<MiddlewarePreset, readonly string[]> = {
  minimal: [],
  api: ['@nextrush/cors', '@nextrush/body-parser', '@nextrush/helmet'],
  full: ['@nextrush/cors', '@nextrush/body-parser', '@nextrush/helmet', '@nextrush/rate-limit', '@nextrush/compression', '@nextrush/request-id'],
};

function expectedPkg(options: ProjectOptions): PkgShape {
  const dependencies: Record<string, string> = { nextrush: '^3.0.5' };
  if (options.runtime !== 'deno') dependencies.dotenv = '^18.0.10';
  if (options.style !== 'functional') dependencies['@nextrush/class'] = '^3.0.5';
  for (const name of MIDDLEWARE_DEPS[options.middleware]) dependencies[name] = '^3.0.5';
  if (options.runtime === 'bun') dependencies['@nextrush/adapter-bun'] = '^3.0.5';
  if (options.runtime === 'deno') dependencies['@nextrush/adapter-deno'] = '^3.0.5';
  const devDependencies: Record<string, string> = {
    oxlint: '1.98.0', '@nextrush/dev': '^3.0.5', '@nextrush/types': '^3.0.5', typescript: '^7.1.2', vitest: '^5.1.2',
  };
  if (options.runtime !== 'deno') devDependencies['@types/node'] = '^24.0.0';
  return {
    name: options.name, version: '0.1.0', private: true, type: 'module',
    ...(options.runtime !== 'deno' ? { engines: { node: '>=24.0.0' } } : {}),
    ...(options.packageManager === 'pnpm' ? { packageManager: 'pnpm@12.30.1' } : {}),
    scripts: SCRIPTS_BY_RUNTIME[options.runtime], dependencies, devDependencies,
  };
}

function expectedTsconfig(style: Style, runtime: Runtime): Record<string, unknown> {
  return {
    compilerOptions: {
      target: 'ES2025', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true,
      esModuleInterop: true, skipLibCheck: true, forceConsistentCasingInFileNames: true,
      resolveJsonModule: true, isolatedModules: true, verbatimModuleSyntax: true,
      ...(runtime !== 'deno' ? { types: ['node'] } : {}),
      sourceMap: true, outDir: './dist', rootDir: './src', declaration: false, declarationMap: false,
      ...(style !== 'functional' ? { experimentalDecorators: true } : {}),
    },
    include: ['src'], exclude: ['dist', 'node_modules'],
  };
}

function expectedDenoJson(style: Style): Record<string, unknown> {
  return {
    compilerOptions: {
      strict: true, isolatedModules: true, verbatimModuleSyntax: true,
      lib: ['deno.window', 'deno.ns', 'deno.unstable'],
      ...(style !== 'functional' ? { experimentalDecorators: true } : {}),
    },
    unstable: ['sloppy-imports'], nodeModulesDir: 'auto',
  };
}

const COMMON_FILES = [
  '.env', '.env.example', '.gitignore', 'AGENTS.md', 'README.md', 'package.json',
  'src/config/index.ts', 'src/env.d.ts', 'src/index.ts', 'tsconfig.json',
];

const STYLE_FILES: Record<Style, readonly string[]> = {
  functional: [
    'src/app.ts', 'src/lib/types.ts', 'src/middleware/logger.ts',
    'src/repositories/__tests__/todos.repository.test.ts', 'src/repositories/todos.repository.ts',
    'src/routes/health.routes.ts', 'src/routes/todos.routes.ts',
    'src/services/__tests__/health.service.test.ts', 'src/services/__tests__/todos.service.test.ts',
    'src/services/health.service.ts', 'src/services/todos.service.ts',
  ],
  'class-based': [
    'src/app.module.ts', 'src/app.ts',
    'src/modules/health/health.controller.ts', 'src/modules/health/health.module.ts', 'src/modules/health/health.service.ts',
    'src/modules/todos/__tests__/todos.controller.test.ts', 'src/modules/todos/__tests__/todos.service.test.ts',
    'src/modules/todos/todos.controller.ts', 'src/modules/todos/todos.module.ts',
    'src/modules/todos/todos.repository.ts', 'src/modules/todos/todos.service.ts',
  ],
  full: [
    'src/app.module.ts', 'src/app.ts', 'src/modules/hello/__tests__/hello.service.test.ts',
    'src/modules/hello/hello.controller.ts', 'src/modules/hello/hello.module.ts', 'src/modules/hello/hello.service.ts',
    'src/routes/health.ts',
  ],
};

function expectedKeys(options: ProjectOptions): string[] {
  const keys = [...COMMON_FILES, ...STYLE_FILES[options.style]];
  if (options.packageManager === 'yarn') keys.push('.yarnrc.yml');
  if (options.runtime === 'deno') keys.push('deno.json');
  return keys.sort();
}

function expectedIndex(runtime: Runtime): string {
  const serveImport = runtime === 'node'
    ? "import { serve } from 'nextrush/node';"
    : `import { serve } from '@nextrush/adapter-${runtime}';`;
  return [
    ...(runtime === 'deno' ? [] : ["import 'dotenv/config';"]),
    serveImport,
    "import { app } from './app.js';",
    "import { config } from './config/index.js';",
    '',
    'await serve(app, { port: config.port, host: config.host });',
    '',
  ].join('\n');
}

const MW_IMPORT_LINES: Record<MiddlewarePreset, readonly string[]> = {
  minimal: [],
  api: ["import { cors } from '@nextrush/cors';", "import { json } from '@nextrush/body-parser';", "import { helmet } from '@nextrush/helmet';"],
  full: [
    "import { cors } from '@nextrush/cors';", "import { json } from '@nextrush/body-parser';", "import { helmet } from '@nextrush/helmet';",
    "import { rateLimit } from '@nextrush/rate-limit';", "import { compression } from '@nextrush/compression';", "import { requestId } from '@nextrush/request-id';",
  ],
};
const MW_SETUP_LINES: Record<MiddlewarePreset, readonly string[]> = {
  minimal: [],
  api: ['app.use(cors());', 'app.use(helmet());', 'app.use(json());'],
  full: ['app.use(cors());', 'app.use(helmet());', 'app.use(json());', 'app.use(rateLimit());', 'app.use(compression());', 'app.use(requestId());'],
};

function expectedApp(style: Style, middleware: MiddlewarePreset): string {
  const setup = MW_SETUP_LINES[middleware];
  const lines: string[] = [
    "import { createApp, createRouter, errorHandler } from 'nextrush';",
  ];
  if (style !== 'functional') {
    lines.push("import { registerModule } from 'nextrush/class';", "import { AppModule } from './app.module.js';");
  }
  lines.push(...MW_IMPORT_LINES[middleware], "import { config } from './config/index.js';");
  if (style === 'functional') {
    lines.push(
      "import { logger } from './middleware/logger.js';",
      "import { healthRouter } from './routes/health.routes.js';",
      "import { todosRouter } from './routes/todos.routes.js';"
    );
  }
  if (style === 'full') lines.push("import { healthRouter } from './routes/health.js';");
  lines.push(
    '', 'const router = createRouter();', 'export const app = createApp({ router, env: config.nodeEnv });', '',
    '// Error handling (first middleware — catches all downstream errors)',
    "app.use(errorHandler({ includeStack: config.nodeEnv !== 'production', isProduction: config.nodeEnv === 'production' }));",
    ''
  );
  if (style === 'functional') {
    lines.push('// Request logging', 'app.use(logger());', '');
    if (setup.length > 0) lines.push('// Middleware', ...setup, '');
    lines.push(
      '// Routes',
      "router.get('/', async (ctx, next) => {",
      "  ctx.set('x-request-tag', 'scaffold');",
      '  await next();',
      '}, (ctx) => {',
      "  ctx.json({ message: 'Welcome to NextRush!' });",
      '});',
      '',
      "app.route('/health', healthRouter);",
      "app.route('/todos', todosRouter);"
    );
  } else {
    if (setup.length > 0) lines.push(style === 'full' ? '// Security & parsing middleware' : '// Middleware', ...setup, '');
    if (style === 'full') lines.push('// Functional routes', "app.route('/health', healthRouter);", '');
    lines.push(
      '// Wire the root module — registers the whole module graph in one call',
      "registerModule(app, AppModule, { prefix: '/api' });"
    );
  }
  lines.push('');
  return lines.join('\n');
}

function expectedConfig(runtime: Runtime): string {
  const read = (name: string): string => (runtime === 'deno' ? `Deno.env.get('${name}')` : `process.env.${name}`);
  const source = runtime === 'deno' ? 'Deno.env.get' : 'process.env';
  return [
    '/** Centralized environment configuration.',
    ' *',
    ' * Read each variable once, convert its type, and provide a default — don\'t',
    ` * scatter ${source} calls across`,
    ' * route handlers. Fail fast on missing required values at startup, not deep in a',
    ' * request handler. A malformed PORT (empty/non-numeric/zero/out-of-range) falls back',
    " * to 8080, and an unknown NODE_ENV falls back to 'development'.",
    ' *',
    ' * @see https://nextrush.dev/docs/production/configuration',
    ' */',
    'const parsePort = (raw: string | undefined): number => {',
    "  if (raw === undefined || raw === '') return 8080;",
    '  const parsed = Number(raw);',
    '  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : 8080;',
    '};',
    '',
    "const parseNodeEnv = (raw: string | undefined): 'development' | 'production' | 'test' =>",
    "  raw === 'production' || raw === 'test' ? raw : 'development';",
    '',
    'export const config = {',
    `  port: parsePort(${read('PORT')}),`,
    `  host: ${read('HOST')} ?? '0.0.0.0',`,
    `  nodeEnv: parseNodeEnv(${read('NODE_ENV')}),`,
    '} as const;',
    '',
  ].join('\n');
}

const EXPECTED_GITIGNORE = `# Dependencies
node_modules/

# Build output
dist/

# Environment
.env
.env.local
.env.*.local

# IDE
.vscode/
.idea/
*.swp
*.swo

# OS
.DS_Store
Thumbs.db

# Logs
*.log
npm-debug.log*
pnpm-debug.log*
`;

describe('generateProject', () => {
  it('matches one literal package.json anchor exactly', () => {
    const files = generateProject(createOptions({ name: 'my-cool-app' }));
    expect(parsePkg(files)).toEqual({
      name: 'my-cool-app', version: '0.1.0', private: true, type: 'module',
      engines: { node: '>=24.0.0' }, packageManager: 'pnpm@12.30.1',
      scripts: { dev: 'nextrush dev', build: 'nextrush build', start: 'node dist/index.js', test: 'vitest run', lint: 'oxlint --deny-warnings' },
      dependencies: { nextrush: '^3.0.5', dotenv: '^18.0.10' },
      devDependencies: {
        oxlint: '1.98.0', '@nextrush/dev': '^3.0.5', '@nextrush/types': '^3.0.5',
        typescript: '^7.1.2', vitest: '^5.1.2', '@types/node': '^24.0.0',
      },
    });
  });

  it('emits the exact README title, structure tree, and per-PM command blocks', () => {
    const readme = generateProject(createOptions({ name: 'test-project' })).get('README.md')!;
    expect(readme.split('\n')[0]).toBe('# test-project');
    const tree = [
      '.env', '.env.example', 'src/app.ts', 'src/config/index.ts', 'src/env.d.ts', 'src/index.ts',
      'src/lib/types.ts', 'src/middleware/logger.ts', 'src/repositories/__tests__/todos.repository.test.ts',
      'src/repositories/todos.repository.ts', 'src/routes/health.routes.ts', 'src/routes/todos.routes.ts',
      'src/services/__tests__/health.service.test.ts', 'src/services/__tests__/todos.service.test.ts',
      'src/services/health.service.ts', 'src/services/todos.service.ts',
    ].join('\n');
    expect(readme).toContain(`## Project Structure\n\n\`\`\`\n${tree}\n\`\`\`\n`);
    const block = (run: string, start: string, test: string): string =>
      ['```bash', '# Development', `${run} dev`, '', '# Build for production', `${run} build`, '', '# Start production server', start, '', '# Run tests', test, '```'].join('\n');
    const cases: readonly (readonly [PackageManager, string])[] = [
      ['npm', block('npm run', 'npm start', 'npm test')],
      ['pnpm', block('pnpm', 'pnpm start', 'pnpm test')],
      ['yarn', block('yarn', 'yarn start', 'yarn test')],
      ['bun', block('bun run', 'bun run start', 'bun run test')],
    ];
    for (const [packageManager, expected] of cases) {
      expect(generateProject(createOptions({ packageManager })).get('README.md'), packageManager).toContain(expected);
    }
    expect(generateProject(createOptions({ runtime: 'deno' })).get('README.md')).toContain(
      'The `start` script loads `.env` via Deno\'s `--env-file=.env`; `nextrush dev`\nloads it through the dev toolchain.'
    );
  });

  it('emits the exact .gitignore and env files for every runtime', () => {
    for (const git of [true, false]) {
      expect(generateProject(createOptions({ git })).get('.gitignore')).toBe(EXPECTED_GITIGNORE);
    }
    expect(sortedKeys(generateProject(createOptions({ git: false })))).toEqual(expectedKeys(createOptions()));
    for (const runtime of RUNTIMES) {
      const files = generateProject(createOptions({ runtime }));
      expect(files.get('src/env.d.ts')).toBe(runtime === 'deno' ? '' : '/// <reference types="@nextrush/types" />\n');
      expect(files.get('.env')).toBe('HOST=0.0.0.0\nPORT=8080\nNODE_ENV=development\n');
      expect(files.get('.env.example')).toBe('# Copy to .env and fill in your values — .env is gitignored.\nHOST=\nPORT=\nNODE_ENV=\n');
    }
  });

  it('emits the exact app.ts for all 9 style/middleware combinations and the exact config per env source', () => {
    for (const style of STYLES) {
      for (const middleware of MIDDLEWARES) {
        const files = generateProject(createOptions({ style, middleware }));
        expect(files.get('src/app.ts'), `${style}/${middleware}`).toBe(expectedApp(style, middleware));
      }
    }
    expect(generateProject(createOptions({ runtime: 'node' })).get('src/config/index.ts')).toBe(expectedConfig('node'));
    expect(generateProject(createOptions({ runtime: 'bun' })).get('src/config/index.ts')).toBe(expectedConfig('bun'));
    expect(generateProject(createOptions({ runtime: 'deno' })).get('src/config/index.ts')).toBe(expectedConfig('deno'));
  });

  it('emits exact representative file contents per style', () => {
    const functional = generateProject(createOptions({ style: 'functional' }));
    expect(functional.get('src/services/todos.service.ts')).toBe(
      `import { BadRequestError, NotFoundError } from 'nextrush';

import type { CreateTodoInput, Todo } from '../lib/types.js';
import type { TodoRepository } from '../repositories/todos.repository.js';

/** Todo business logic — validation and filtering layered over the repository.
 * Throws framework HTTP errors (NotFoundError / BadRequestError) for expected
 * error conditions; the built-in errorHandler middleware formats the response. */
export function createTodoService(repository: TodoRepository) {
  return {
    list(status?: string): Todo[] {
      const all = repository.findAll();
      if (status !== 'completed' && status !== 'pending') return all;
      const completed = status === 'completed';
      return all.filter((todo) => todo.completed === completed);
    },

    get(id: string): Todo {
      const todo = repository.findById(id);
      if (!todo) throw new NotFoundError('Todo not found');
      return todo;
    },

    create(input: CreateTodoInput): Todo {
      const title = input.title.trim();
      if (!title) throw new BadRequestError('Todo title is required');
      return repository.save({ title, completed: input.completed ?? false });
    },

    remove(id: string): void {
      if (!repository.delete(id)) throw new NotFoundError('Todo not found');
    },
  };
}

export type TodoService = ReturnType<typeof createTodoService>;
`
    );
    const classBased = generateProject(createOptions({ style: 'class-based' }));
    expect(classBased.get('src/modules/todos/todos.controller.ts')).toBe(
      `import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from 'nextrush/class';
import type { Todo } from './todos.repository.js';
import type { CreateTodoInput } from './todos.service.js';
import { TodosService } from './todos.service.js';

@Controller('/todos')
export class TodosController {
  static readonly inject = [TodosService] as const;
  private readonly todos: TodosService;

  constructor(todos: TodosService) {
    this.todos = todos;
  }

  @Get()
  list(@Query('status') status?: string): Todo[] {
    return this.todos.list(status);
  }

  @Get(':id')
  get(@Param('id') id: string): Todo {
    return this.todos.get(id);
  }

  @Post()
  @HttpCode(201)
  create(@Body() input: CreateTodoInput): Todo {
    return this.todos.create(input);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string): void {
    this.todos.remove(id);
  }
}
`
    );
    const full = generateProject(createOptions({ style: 'full' }));
    expect(full.get('src/modules/hello/hello.controller.ts')).toBe(
      `import { Controller, Get, Post, Body } from 'nextrush/class';
import { HelloService } from './hello.service.js';

@Controller('/hello')
export class HelloController {
  static readonly inject = [HelloService] as const;
  private readonly helloService: HelloService;

  constructor(helloService: HelloService) {
    this.helloService = helloService;
  }

  @Get()
  greet() {
    return this.helloService.greet();
  }

  @Post()
  greetByName(@Body() body: { name: string }) {
    return this.helloService.greetByName(body.name);
  }
}
`
    );
  });

  it('matches exact file sets, package.json, tsconfig, entrypoint, and env.d.ts for all 108 combinations', () => {
    for (const style of STYLES) {
      for (const runtime of RUNTIMES) {
        for (const middleware of MIDDLEWARES) {
          for (const packageManager of PACKAGE_MANAGERS) {
            const options = createOptions({ style, runtime, middleware, packageManager });
            const label = JSON.stringify({ style, runtime, middleware, packageManager });
            const files = generateProject(options);
            expect(sortedKeys(files), label).toEqual(expectedKeys(options));
            expect(parsePkg(files), label).toEqual(expectedPkg(options));
            expect(parseJson(files, 'tsconfig.json'), label).toEqual(expectedTsconfig(style, runtime));
            expect(files.get('src/index.ts'), label).toBe(expectedIndex(runtime));
            expect(files.get('src/env.d.ts'), label).toBe(runtime === 'deno' ? '' : '/// <reference types="@nextrush/types" />\n');
            if (runtime === 'deno') expect(parseJson(files, 'deno.json'), label).toEqual(expectedDenoJson(style));
            if (packageManager === 'yarn') expect(files.get('.yarnrc.yml'), label).toBe('nodeLinker: node-modules\n');
            for (const key of files.keys()) {
              expect(/^[A-Za-z0-9._\-/]+$/.test(key), `${label} key=${key}`).toBe(true);
              expect(key.includes('\\'), `${label} key=${key}`).toBe(false);
              expect(key.startsWith('/'), `${label} key=${key}`).toBe(false);
              expect(key.split('/').includes('..'), `${label} key=${key}`).toBe(false);
            }
          }
        }
      }
    }
  });

  it('rejects and sanitizes hostile names/paths with exact pipeline outcomes', () => {
    const invalid = 'Invalid package name. Use lowercase letters, digits, hyphens, dots, or underscores.';
    const required = 'Project name is required';
    const rows: readonly (readonly [string, string, string | undefined, string | undefined])[] = [
      ['../evil', 'evil', undefined, invalid],
      ['/abs/path', 'path', undefined, invalid],
      ['%2e%2e/evil', 'evil', undefined, invalid],
      ['%2e%2e', '2e-2e', undefined, invalid],
      ['a\0b', 'a-b', undefined, invalid],
      ['a/b\0c', 'b-c', undefined, invalid],
      ['', '', required, required],
      ['   ', '', required, invalid],
      ['---', '', required, undefined],
      ['...', '..', invalid, invalid],
      ['..', '.', invalid, invalid],
      ['My App', 'my-app', undefined, invalid],
      ['UPPER_CASE', 'upper_case', undefined, invalid],
      ['.hidden', 'hidden', undefined, invalid],
      ['éclair', 'clair', undefined, invalid],
      ['@scope/pkg', 'pkg', undefined, undefined],
      ['a//b', 'b', undefined, invalid],
      ['good-name_1.2', 'good-name_1.2', undefined, undefined],
      ['~tilde', '~tilde', undefined, undefined],
      ['.', 'myproj', undefined, invalid],
    ];
    for (const [input, derived, derivedError, rawError] of rows) {
      const actual = deriveProjectName(input, '/home/x/myproj');
      expect(actual, input).toBe(derived);
      expect(validateProjectName(actual), input).toBe(derivedError);
      expect(validateProjectName(input), input).toBe(rawError);
    }
    expect(toPackageName(String.raw`C:\evil\app`)).toBe('c-evil-app');
    expect(toPackageName('a\0b')).toBe('a-b');
    const windows = process.platform === 'win32';
    expect(deriveProjectName(String.raw`C:\evil\app`, '/home/x/myproj')).toBe(windows ? 'app' : 'c-evil-app');
    expect(deriveProjectName(String.raw`..\evil`, '/home/x/myproj')).toBe(windows ? 'evil' : '.-evil');
    expect(validateProjectName(deriveProjectName(String.raw`..\evil`, '/home/x/myproj'))).toBe(windows ? undefined : invalid);
  });

  it('rejects invalid CLI options with exact payloads', () => {
    const rows: readonly (readonly [string[], string, string, string])[] = [
      [['--style', 'bogus'], 'INVALID_STYLE', 'Invalid value "bogus" for --style. Expected one of: functional, class-based, full.', 'Choose one of the documented --style values, or run create-nextrush --help.'],
      [['--runtime', 'bogus'], 'INVALID_RUNTIME', 'Invalid value "bogus" for --runtime. Expected one of: node, bun, deno.', 'Choose one of the documented --runtime values, or run create-nextrush --help.'],
      [['--middleware', 'bogus'], 'INVALID_MIDDLEWARE', 'Invalid value "bogus" for --middleware. Expected one of: minimal, api, full.', 'Choose one of the documented --middleware values, or run create-nextrush --help.'],
      [['--pm', 'bogus'], 'INVALID_PACKAGE_MANAGER', 'Invalid value "bogus" for --pm. Expected one of: npm, pnpm, yarn, bun.', 'Choose one of the documented --pm values, or run create-nextrush --help.'],
      [['--preset', 'bogus'], 'INVALID_PRESET', 'Invalid value "bogus" for --preset. Expected one of: production.', 'Choose one of the documented --preset values, or run create-nextrush --help.'],
      [['--example', 'bogus'], 'INVALID_EXAMPLE', 'Invalid value "bogus" for --example. Expected one of: secure-api.', 'Choose one of the documented --example values, or run create-nextrush --help.'],
      [['--bogus'], 'UNKNOWN_OPTION', 'Unknown option "--bogus".', 'Run create-nextrush --help to see supported options.'],
      [['--style'], 'MISSING_OPTION_VALUE', 'Option "--style" requires a value.', 'Run create-nextrush --help, then provide a value after --style.'],
      [['--style', '--runtime'], 'MISSING_OPTION_VALUE', 'Option "--style" requires a value.', 'Run create-nextrush --help, then provide a value after --style.'],
      [['first', 'second'], 'UNEXPECTED_POSITIONAL', 'Unexpected positional argument "second".', 'Pass one project directory, then use named options for all other choices.'],
    ];
    for (const [argv, code, message, remediation] of rows) {
      let caught: unknown;
      try {
        parseArgs(['node', 'create-nextrush', ...argv]);
      } catch (error) {
        caught = error;
      }
      expect(caught, code).toBeInstanceOf(CliInputError);
      expect((caught as CliInputError).toPayload(), code).toEqual({ code, message, remediation });
    }
  });

  it('gates non-empty targets exactly via isDirectoryEmpty', () => {
    const root = mkdtempSync(join(tmpdir(), 'nextrush-u7-'));
    try {
      expect(isDirectoryEmpty(join(root, 'missing'))).toBe(true);
      expect(isDirectoryEmpty(root)).toBe(true);
      writeFileSync(join(root, 'occupied.txt'), 'x', 'utf-8');
      expect(isDirectoryEmpty(root)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
