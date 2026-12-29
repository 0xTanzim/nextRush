import { MIDDLEWARE_IMPORTS, MIDDLEWARE_SETUP } from '../constants.js';
import type { FileMap, ProjectOptions, Runtime } from '../types.js';
import { getRunCommand } from '../utils.js';
import { getExampleReadmeSection } from './example.js';
import { getDependencies, getPackageMetadata, getRuntimeScripts } from './package-json.js';

export { generateTsconfig } from './tsconfig.js';
export { getDependencies };

export function generatePackageJson(options: ProjectOptions): string {
  const deps = getDependencies(options);
  const scripts = getRuntimeScripts(options.runtime);
  const metadata = getPackageMetadata(options.packageManager, options.runtime);

  const pkg: Record<string, unknown> = {
    name: options.name,
    version: '0.1.0',
    private: true,
    type: 'module',
    engines: metadata.engines,
    ...(metadata.packageManager ? { packageManager: metadata.packageManager } : {}),
    scripts,
    dependencies: deps.dependencies,
    devDependencies: deps.devDependencies,
  };

  return JSON.stringify(pkg, null, 2) + '\n';
}

export function generateGitignore(): string {
  return `# Dependencies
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
}

const MAX_PORT = 65535;

export function generateConfig(options: ProjectOptions): string {
  /* eslint-disable-next-line nextrush/no-runtime-identity-capability -- scaffolder emits a runtime-specific env-reading snippet for the GENERATED project's config; not a capability decision in this CLI's own request path */
  const isDeno = options.runtime === 'deno';
  const readEnv = (name: string): string => (isDeno ? `Deno.env.get('${name}')` : `process.env.${name}`);
  const envSource = isDeno ? 'Deno.env.get' : 'process.env';

  return `/** Centralized environment configuration.
 *
 * Read each variable once, convert its type, and provide a default — don't
 * scatter ${envSource} calls across
 * route handlers. Fail fast on missing required values at startup, not deep in a
 * request handler. A malformed PORT (empty/non-numeric/zero/out-of-range) falls back
 * to 8080, and an unknown NODE_ENV falls back to 'development'.
 *
 * @see https://nextrush.dev/docs/production/configuration
 */
const parsePort = (raw: string | undefined): number => {
  if (raw === undefined || raw === '') return 8080;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= ${String(MAX_PORT)} ? parsed : 8080;
};

const parseNodeEnv = (raw: string | undefined): 'development' | 'production' | 'test' =>
  raw === 'production' || raw === 'test' ? raw : 'development';

export const config = {
  port: parsePort(${readEnv('PORT')}),
  host: ${readEnv('HOST')} ?? '0.0.0.0',
  nodeEnv: parseNodeEnv(${readEnv('NODE_ENV')}),
} as const;
`;
}

export function generateEnvFiles(): { path: string; content: string }[] {
  const example = `.env.example`;
  const exampleContent = `# Copy to .env and fill in your values — .env is gitignored.
HOST=
PORT=
NODE_ENV=
`;

  return [
    { path: '.env', content: `HOST=0.0.0.0\nPORT=8080\nNODE_ENV=development\n` },
    { path: example, content: exampleContent },
  ];
}

export function generateYarnrc(): string {
  return `nodeLinker: node-modules
`;
}

export function generateReadme(options: ProjectOptions, files: FileMap): string {
  const pmRun = getRunCommand(options.packageManager);
  /* eslint-disable nextrush/no-runtime-identity-capability -- scaffolder emits runtime-specific docs from user choice, not a capability decision in this CLI's own request path */
  const loadingNote =
    options.runtime === 'deno'
      ? `The \`start\` script loads \`.env\` via Deno's \`--env-file=.env\`; \`nextrush dev\`
loads it through the dev toolchain.`
      : `The entrypoint loads \`.env\` via \`dotenv\` (first import).`;

  const loaderName = options.runtime === 'deno' ? '`--env-file`' : 'dotenv';
  /* eslint-enable nextrush/no-runtime-identity-capability */

  return `# ${options.name}

A [NextRush](https://github.com/0xTanzim/nextRush) project.

## Getting Started

\`\`\`bash
# Development
${pmRun} dev

# Build for production
${pmRun} build

# Start production server
${pmRun === 'npm run' ? 'npm start' : `${pmRun} start`}

# Run tests
${pmRun === 'npm run' ? 'npm test' : `${pmRun} test`}
\`\`\`

## Environment

The project ships a \`.env\` with sensible defaults and a committed \`.env.example\`
documenting the variables. \`.env\` is gitignored — never commit it. ${loadingNote}

| Variable   | Default       | Description                              |
| ---------- | ------------- | ---------------------------------------- |
| \`HOST\`    | \`0.0.0.0\`    | Interface the server binds to            |
| \`PORT\`    | \`8080\`       | Port the server listens on               |
| \`NODE_ENV\` | \`development\` | \`development\` / \`production\` / \`test\` |

> [!NOTE]
> Under \`${pmRun} dev\`, the NextRush dev toolchain injects \`PORT\` and
> \`NODE_ENV=development\` into the spawned process, which takes precedence over
> \`.env\` (${loaderName} does not overwrite existing env). To change the dev port, pass
> \`--port\` to the dev command or set it in \`nextrush.config.ts\`. The production start
> (\`${pmRun} start\`) honors \`.env\` directly.

## Production

Validate the production build locally before deploying:

\`\`\`bash
${pmRun} build
${pmRun === 'npm run' ? 'npm start' : `${pmRun} start`}
# then open the health endpoint: http://localhost:8080/health
\`\`\`

See the [production documentation](https://nextrush.dev/docs/production) for deployment,
configuration, and operations guidance.

## Project Structure

\`\`\`
${renderFileTree(files)}
\`\`\`
${getExampleReadmeSection(options)}
## Learn More

- [NextRush Documentation](https://github.com/0xTanzim/nextRush/tree/main/apps/website)
- [GitHub](https://github.com/0xTanzim/nextRush)
`;
}

function renderFileTree(files: FileMap): string {
  const envFiles = [...files.keys()]
    .filter((path) => path === '.env' || path === '.env.example')
    .sort();
  const srcFiles = [...files.keys()].filter((path) => path.startsWith('src/')).sort();
  return [...envFiles, ...srcFiles].join('\n');
}

export function generateEnvDts(options: ProjectOptions): string {
  // capability-exempt: scaffolder emits runtime-specific project files from user choice
  if (options.runtime === 'deno') {
    return '';
  }
  return `/// <reference types="@nextrush/types" />
`;
}

export function getAppImports(extraNextrushImports: readonly string[] = []): string[] {
  const names = ['createApp', 'createRouter', ...extraNextrushImports];
  return [`import { ${names.join(', ')} } from 'nextrush';`];
}

export function getServeEntrypointImports(runtime: Runtime): string[] {
  const imports: string[] = [];
  // capability-exempt: scaffolder emits a runtime-specific template snippet for the generated project
  if (runtime !== 'deno') {
    imports.push("import 'dotenv/config';");
  }

  /* eslint-disable nextrush/no-runtime-identity-capability -- scaffolder emits runtime-specific template snippets for the GENERATED project; not a capability decision in this CLI's own request path */
  if (runtime === 'node') {
    imports.push("import { serve } from 'nextrush/node';");
    return imports;
  }

  const adapterPackage = runtime === 'bun' ? '@nextrush/adapter-bun' : '@nextrush/adapter-deno';
  /* eslint-enable nextrush/no-runtime-identity-capability */

  imports.push(`import { serve } from '${adapterPackage}';`);
  return imports;
}

export interface AppTemplateSpec {
  readonly leadingImports?: readonly string[];
  readonly localImports?: readonly string[];
  readonly beforeMiddleware?: readonly string[];
  readonly middlewareHeading?: string;
  readonly routes: readonly string[];
}

export function generateAppTemplate(options: ProjectOptions, spec: AppTemplateSpec): string {
  const middlewareImports = MIDDLEWARE_IMPORTS[options.middleware];
  const middlewareSetup = MIDDLEWARE_SETUP[options.middleware];
  const lines: string[] = [...getAppImports(['errorHandler']), ...(spec.leadingImports ?? [])];

  if (middlewareImports) {
    lines.push(middlewareImports);
  }

  lines.push("import { config } from './config/index.js';");
  if (spec.localImports) {
    lines.push(...spec.localImports);
  }
  lines.push('');
  lines.push('const router = createRouter();');
  lines.push('export const app = createApp({ router, env: config.nodeEnv });');
  lines.push('');
  lines.push('// Error handling (first middleware — catches all downstream errors)');
  lines.push(
    "app.use(errorHandler({ includeStack: config.nodeEnv !== 'production', isProduction: config.nodeEnv === 'production' }));"
  );
  lines.push('');

  if (spec.beforeMiddleware) {
    lines.push(...spec.beforeMiddleware);
  }

  if (middlewareSetup) {
    lines.push(`// ${spec.middlewareHeading ?? 'Middleware'}`);
    lines.push(middlewareSetup);
    lines.push('');
  }

  lines.push(...spec.routes);
  lines.push('');

  return lines.join('\n');
}

export function getServerStartLine(): string {
  return `await serve(app, { port: config.port, host: config.host });`;
}
