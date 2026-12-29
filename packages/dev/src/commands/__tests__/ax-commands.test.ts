import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import { getActiveAxCapture } from '../../app-entry/load-app-entry.js';
import { runAxCommand } from '../ax-commands.js';

const TEST_SERVE = Symbol.for('nextrush.test.serve');
const DEV_DIST_URL = pathToFileURL(resolve(process.cwd(), 'dist/index.js')).href;

const SERVE_PRELUDE = `
const inProcessServe = globalThis[Symbol.for('nextrush.test.serve')];
async function serve(app, options) {
  if (typeof inProcessServe === 'function') return inProcessServe(app, options);
  const { getActiveAxCapture } = await import(${JSON.stringify(DEV_DIST_URL)});
  const capture = getActiveAxCapture();
  if (typeof capture === 'function') return capture(app);
  throw new Error('REAL_LISTEN_REACHED on port ' + options.port);
}
`;

const FUNCTIONAL_APP = `import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
${SERVE_PRELUDE}
const router = createRouter();
router.route('GET', '/health', (ctx) => ctx.json({ ok: true }));
router.route('GET', '/users/:id', (ctx) => {
  console.log('handler debug line');
  return ctx.json({ id: ctx.params.id });
});
export const app = createApp();
app.route('/', router);
await serve(app, { port: 8080 });
`;

const MODULE_APP = `import { Module, Service, defineController } from '@nextrush/class';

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
Module({ providers: [HealthService], controllers: [HealthController] })(AppModule);
`;

function moduleDeclarations(): string {
  return MODULE_APP.replace('export class AppModule {}', 'class AppModule {}');
}

function registeredOnlyEntry(): string {
  return `import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { registerModuleAsync } from '@nextrush/class';
${moduleDeclarations()}
const app = createApp({ router: createRouter() });
export const registered = await registerModuleAsync(app, AppModule);
`;
}

function directAppEntry(): string {
  return `import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { registerModuleAsync } from '@nextrush/class';
${moduleDeclarations()}
export const app = createApp({ router: createRouter() });
await registerModuleAsync(app, AppModule);
`;
}

interface Envelope {
  readonly schema: string;
  readonly ok: boolean;
  readonly command: string;
  readonly data?: Record<string, unknown>;
  readonly error?: { readonly code: string; readonly status: number; readonly fix?: string };
}

function parse(text: string): Envelope {
  return JSON.parse(text) as Envelope;
}

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolvePort) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolvePort(true);
    });
    socket.once('error', () => {
      resolvePort(false);
    });
  });
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args],
    { cwd, stdio: 'pipe', encoding: 'utf8' },
  );
}

describe('ax commands', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nr-ax-commands-'));
    mkdirSync(join(dir, 'node_modules', '@nextrush'), { recursive: true });
    symlinkSync(resolve(process.cwd(), '../core'), join(dir, 'node_modules', '@nextrush', 'core'));
    symlinkSync(resolve(process.cwd(), '../router'), join(dir, 'node_modules', '@nextrush', 'router'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module' }));
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'index.ts'), FUNCTIONAL_APP);
    (globalThis as Record<symbol, unknown>)[TEST_SERVE] = async (
      app: unknown,
      options: { port: number },
    ) => {
      const capture = getActiveAxCapture();
      if (typeof capture === 'function') return capture(app);
      throw new Error(`REAL_LISTEN_REACHED on port ${String(options.port)}`);
    };
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, TEST_SERVE);
    rmSync(dir, { recursive: true, force: true });
  });

  describe('inspect on a functional app', () => {
    it('emits the model envelope for a top-level serve() entry without binding a port', async () => {
      const result = await runAxCommand('inspect', [], dir);

      expect(result.exitCode).toBe(0);
      const parsed = parse(result.text);
      expect(parsed).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'inspect' });
      expect(parsed.data).toMatchObject({ schema: 'nextrush.model.v1' });
      expect(JSON.stringify(parsed.data)).toContain('/health');
    });

    it('inspects a project that depends only on the nextrush meta-package', async () => {
      rmSync(join(dir, 'node_modules', '@nextrush'), { recursive: true, force: true });
      symlinkSync(resolve(process.cwd(), '../nextrush'), join(dir, 'node_modules', 'nextrush'));
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        `import { createApp } from 'nextrush';
${SERVE_PRELUDE}
export const app = createApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));
await serve(app, { port: 8080 });
`,
      );

      const result = await runAxCommand('inspect', [], dir);

      expect(result.exitCode).toBe(0);
      const parsed = parse(result.text);
      expect(parsed).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'inspect' });
      expect(parsed.data).toMatchObject({ schema: 'nextrush.model.v1' });
      expect(JSON.stringify(parsed.data)).toContain('/health');
    });

    it('still reports a missing app as NR_ENTRY_NOT_APPLICATION for plain JS exports', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), 'export const app = { nope: true };\n');

      const result = await runAxCommand('inspect', [], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'NR_ENTRY_NOT_APPLICATION', status: 422 });
    });
  });

  describe('inspect on a @Module class entry', () => {
    beforeEach(() => {
      symlinkSync(resolve(process.cwd(), '../class'), join(dir, 'node_modules', '@nextrush', 'class'));
    });

    it('keeps the legacy module-graph payload for inspect on a @Module entry', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), MODULE_APP);

      const result = await runAxCommand('inspect', [], dir);

      expect(result.exitCode).toBe(0);
      const parsed = parse(result.text);
      expect(parsed).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'inspect' });
      expect(parsed.data?.modules).toEqual([expect.objectContaining({ name: 'AppModule' })]);
      expect(parsed.data?.routes).toEqual([expect.objectContaining({ method: 'GET' })]);
    });

    it('keeps stdout valid JSON when the entry logs during import', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), `console.log('import-time noise');\n${MODULE_APP}`);

      const result = await runAxCommand('inspect', [], dir);

      expect(parse(result.text)).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'inspect' });
    });

    it('renders the diagram as structured data with --mermaid', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), MODULE_APP);

      const result = await runAxCommand('inspect', ['--mermaid'], dir);

      expect(result.exitCode).toBe(0);
      expect(parse(result.text).data).toMatchObject({ format: 'mermaid' });
      expect(String(parse(result.text).data?.diagram)).toMatch(/^flowchart TD/);
    });
  });

  describe('universal entry resolution', () => {
    beforeEach(() => {
      symlinkSync(resolve(process.cwd(), '../class'), join(dir, 'node_modules', '@nextrush', 'class'));
    });

    it('serves tree and routes for a @Module class entry without a functional export', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), MODULE_APP);

      const tree = parse((await runAxCommand('tree', [], dir)).text);
      const routes = parse((await runAxCommand('routes', [], dir)).text);

      expect(tree).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'tree' });
      expect(JSON.stringify(tree.data)).toContain('/health');
      expect(routes).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'routes' });
      expect(JSON.stringify(routes.data)).toContain('/health');
    });

    it('calls a zero-arg default factory and keeps its import-time stdout out of the envelope', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        `import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
export default function buildApp() {
  console.log('factory noise');
  const router = createRouter();
  router.route('GET', '/ping', (ctx) => ctx.json({ pong: true }));
  const app = createApp();
  app.route('/', router);
  return app;
}
`,
      );

      const result = await runAxCommand('routes', [], dir);

      expect(result.exitCode).toBe(0);
      const parsed = parse(result.text);
      expect(parsed).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'routes' });
      expect(JSON.stringify(parsed.data)).toContain('/ping');
    });

    it('awaits an async zero-arg factory that exports app', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        `import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
export async function app() {
  await Promise.resolve();
  const router = createRouter();
  router.route('GET', '/async-ping', (ctx) => ctx.json({ pong: true }));
  const built = createApp();
  built.route('/', router);
  return built;
}
`,
      );

      const parsed = parse((await runAxCommand('routes', [], dir)).text);

      expect(parsed).toMatchObject({ ok: true, command: 'routes' });
      expect(JSON.stringify(parsed.data)).toContain('/async-ping');
    });

    it('reports NR_ENTRY_NOT_APPLICATION when a zero-arg factory returns a non-app', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), 'export default function nope() {\n  return { notAnApp: true };\n}\n');

      const result = await runAxCommand('tree', [], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'NR_ENTRY_NOT_APPLICATION', status: 422 });
    });

    it('reports NR_ENTRY_LOAD_FAILED with the factory message when a zero-arg factory throws', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        "export default function boom() {\n  throw new Error('factory exploded');\n}\n",
      );

      const result = await runAxCommand('tree', [], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'NR_ENTRY_LOAD_FAILED', status: 500 });
      expect(result.text).toContain('factory exploded');
    });

    it('projects a registered-only entry through the AX commands via the app it was registered on', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        `import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { registerModuleAsync } from '@nextrush/class';
${MODULE_APP.replace('export class AppModule {}', 'class AppModule {}')}
const app = createApp({ router: createRouter() });
export const registered = await registerModuleAsync(app, AppModule);
`,
      );

      const tree = parse((await runAxCommand('tree', [], dir)).text);
      const routes = parse((await runAxCommand('routes', [], dir)).text);

      expect(tree).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'tree' });
      expect(JSON.stringify(tree.data)).toContain('/health');
      expect(routes).toMatchObject({ ok: true, command: 'routes' });
      expect(JSON.stringify(routes.data)).toContain('/health');
    });

    it('runs every applicable AX command on a registered-only entry', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), registeredOnlyEntry());

      for (const command of ['tree', 'routes', 'middleware', 'doctor', 'context', 'snapshot']) {
        const parsed = parse((await runAxCommand(command, [], dir)).text);
        expect(parsed).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command });
      }
      const explain = parse((await runAxCommand('explain', ['GET /health'], dir)).text);
      expect(explain).toMatchObject({ ok: true, command: 'explain' });
      const request = parse((await runAxCommand('request', ['/health'], dir)).text);
      expect(request.data).toMatchObject({ schema: 'nextrush.trace.v1', status: 200, body: { ok: true } });
    });

    it('produces the same topology for a registered-only entry and a direct app export', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), registeredOnlyEntry());
      const registeredTree = parse((await runAxCommand('tree', [], dir)).text).data;

      writeFileSync(join(dir, 'src', 'index.ts'), directAppEntry());
      const directTree = parse((await runAxCommand('tree', [], dir)).text).data;

      expect(registeredTree).toEqual(directTree);
    });

    it('shuts down the registered application it was given when the target is disposed', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        registeredOnlyEntry().replace(
          'check() { return { ok: true }; }',
          "check() { return { ok: true }; }\n  onShutdown() { globalThis.__axRegisteredShutdowns = (globalThis.__axRegisteredShutdowns ?? 0) + 1; }",
        ),
      );
      Reflect.deleteProperty(globalThis, '__axRegisteredShutdowns');
      const { loadAxTarget, isCliError } = await import('../ax-target.js');

      const target = await loadAxTarget('src/index.ts', dir);
      if (isCliError(target)) throw new Error(target.message);
      expect(target.origin).toBe('registered');

      await target.dispose();

      expect(Reflect.get(globalThis, '__axRegisteredShutdowns')).toBe(1);
    });

    it('reports shutdown failures of a bootstrapped module to stderr instead of dropping them', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        MODULE_APP.replace(
          'check() { return { ok: true }; }',
          "check() { return { ok: true }; }\n  onShutdown() { throw new Error('db pool refused to close'); }",
        ),
      );
      const { loadAxTarget, isCliError } = await import('../ax-target.js');
      const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

      try {
        const target = await loadAxTarget('src/index.ts', dir);
        if (isCliError(target)) throw new Error(target.message);

        await target.dispose();

        const written = stderrSpy.mock.calls.map((call) => String(call[0])).join('');
        expect(written).toContain('shutdown error: db pool refused to close');
      } finally {
        stderrSpy.mockRestore();
      }
    });

    it('never constructs a non-module class export while searching for an app', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        "export class Helper {\n  constructor() {\n    throw new Error('plain class must not be constructed');\n  }\n}\n",
      );

      const result = await runAxCommand('tree', [], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'NR_ENTRY_NOT_APPLICATION' });
      expect(result.text).not.toContain('must not be constructed');
    });

    it('keeps stdout JSON-clean when a module logs during bootstrap and shutdown', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        MODULE_APP.replace(
          'constructor(health) { this.health = health; }',
          "constructor(health) { this.health = health; }\n  static warm() { console.log('controller warm'); }",
        ).replace(
          'check() { return { ok: true }; }',
          "check() { return { ok: true }; }\n  onShutdown() { console.log('shutdown noise'); }",
        ).replace('class HealthService {', "class HealthService {\n  constructor() { console.log('service constructed'); }"),
      );
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

      try {
        const result = await runAxCommand('tree', [], dir);

        expect(logSpy).not.toHaveBeenCalled();
        expect(parse(result.text)).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'tree' });
      } finally {
        logSpy.mockRestore();
      }
    });

    it('shuts down a bootstrapped @Module app when its target is disposed', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        MODULE_APP.replace(
          'check() { return { ok: true }; }',
          "check() { return { ok: true }; }\n  onShutdown() { globalThis.__axShutdowns = (globalThis.__axShutdowns ?? 0) + 1; }",
        ),
      );
      Reflect.deleteProperty(globalThis, '__axShutdowns');
      const { loadAxTarget, isCliError } = await import('../ax-target.js');

      const target = await loadAxTarget('src/index.ts', dir);
      if (isCliError(target)) throw new Error(target.message);
      expect(Reflect.get(globalThis, '__axShutdowns')).toBeUndefined();

      await target.dispose();

      expect(Reflect.get(globalThis, '__axShutdowns')).toBe(1);
    });
  });

  describe('entry execution safety', () => {
    beforeEach(() => {
      symlinkSync(resolve(process.cwd(), '../nextrush'), join(dir, 'node_modules', 'nextrush'));
    });

    it('never binds the real serve() port while inspecting the entry', async () => {
      const port = 39124;
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        `import { createApp } from 'nextrush';
import { serve } from 'nextrush/node';
export const app = createApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));
await serve(app, { port: ${String(port)} });
`,
      );

      const result = await runAxCommand('routes', [], dir);

      expect(result.exitCode).toBe(0);
      expect(JSON.stringify(parse(result.text).data)).toContain('/health');
      expect(await isPortOpen(port)).toBe(false);
    });

    it('never binds the real listen() port while inspecting the entry', async () => {
      const port = 39125;
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        `import { createApp } from 'nextrush';
import { listen } from 'nextrush/node';
export const app = createApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));
await listen(app, ${String(port)});
`,
      );

      const result = await runAxCommand('routes', [], dir);

      expect(result.exitCode).toBe(0);
      expect(JSON.stringify(parse(result.text).data)).toContain('/health');
      expect(await isPortOpen(port)).toBe(false);
    });

    it('keeps the envelope valid when the entry writes raw bytes to stdout during import', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), `process.stdout.write('raw stdout noise\\n');\n${FUNCTIONAL_APP}`);

      const result = await runAxCommand('routes', [], dir);

      expect(result.exitCode).toBe(0);
      expect(parse(result.text)).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'routes' });
    });

    it('accepts a positional entry path for routes', async () => {
      const result = await runAxCommand('routes', ['src/index.ts'], dir);

      expect(result.exitCode).toBe(0);
      expect(parse(result.text)).toMatchObject({ ok: true, command: 'routes' });
      expect(JSON.stringify(parse(result.text).data)).toContain('/health');
    });
  });

  describe('plain output', () => {
    it('renders a projection as a key-value outline instead of the JSON envelope', async () => {
      const result = await runAxCommand('routes', ['--plain'], dir);

      expect(result.exitCode).toBe(0);
      expect(result.text).not.toContain('nextrush.cli.v1');
      expect(() => {
        JSON.parse(result.text);
      }).toThrow();
      expect(result.text).toContain('/health');
    });

    it('renders a failure as a labelled error line with its fix', async () => {
      writeFileSync(join(dir, 'src', 'index.ts'), 'export const app = { nope: true };\n');

      const result = await runAxCommand('tree', ['--plain'], dir);

      expect(result.exitCode).toBe(1);
      expect(result.text).toMatch(/^error \[NR_ENTRY_NOT_APPLICATION\]: /);
      expect(result.text).toContain('\nfix: ');
    });
  });

  describe('request', () => {
    it('returns a nextrush.trace.v1 report for a matched route', async () => {
      const result = await runAxCommand('request', ['/users/42'], dir);

      expect(result.exitCode).toBe(0);
      expect(parse(result.text).data).toMatchObject({
        schema: 'nextrush.trace.v1',
        method: 'GET',
        path: '/users/42',
        status: 200,
        body: { id: '42' },
      });
    });

    it('captures handler console output inside the trace logs while stdout stays valid JSON', async () => {
      const result = await runAxCommand('request', ['/users/7', '--trace'], dir);

      expect(parse(result.text)).toMatchObject({ ok: true, command: 'request' });
      expect(parse(result.text).data).toMatchObject({ logs: ['handler debug line'] });
    });

    it('attributes a 404 to routing with an explain payload', async () => {
      const result = await runAxCommand('request', ['/missing'], dir);

      expect(parse(result.text).data).toMatchObject({
        status: 404,
        attribution: { category: 'ROUTING_404_405', explain: { reason: 'NO_ROUTE' } },
      });
    });

    it('fails with CLI_USAGE when no path is given', async () => {
      const result = await runAxCommand('request', [], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'CLI_USAGE', status: 400 });
    });
  });

  describe('batch', () => {
    it('accepts an absolute steps file path instead of treating it as a request path', async () => {
      const stepsFile = join(dir, 'steps.json');
      writeFileSync(stepsFile, JSON.stringify([{ path: '/health', expect: { status: 200 } }]));

      const result = await runAxCommand('batch', [stepsFile], dir);

      expect(result.exitCode).toBe(0);
      expect(parse(result.text).data).toMatchObject({ schema: 'nextrush.batch.v1', ok: true });
    });

    it('exits 0 when every expectation passes', async () => {
      writeFileSync(
        join(dir, 'steps.json'),
        JSON.stringify([{ path: '/health', expect: { status: 200 } }]),
      );

      const result = await runAxCommand('batch', ['steps.json'], dir);

      expect(result.exitCode).toBe(0);
      expect(parse(result.text).data).toMatchObject({
        schema: 'nextrush.batch.v1',
        ok: true,
        summary: { total: 1, passed: 1, failed: 0 },
      });
    });

    it('exits 1 with the failing step counted when an expectation fails', async () => {
      writeFileSync(
        join(dir, 'steps.json'),
        JSON.stringify([
          { path: '/health', expect: { status: 200 } },
          { path: '/users/7', expect: { status: 404 } },
        ]),
      );

      const result = await runAxCommand('batch', ['steps.json'], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).data).toMatchObject({ ok: false, summary: { total: 2, failed: 1 } });
    });

    it('reports a missing steps file as NR_BATCH_INPUT_NOT_FOUND', async () => {
      const result = await runAxCommand('batch', ['absent.json'], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'NR_BATCH_INPUT_NOT_FOUND', status: 404 });
    });

    it('reports malformed steps as NR_BATCH_INPUT_INVALID', async () => {
      writeFileSync(join(dir, 'bad.json'), '{ not json');

      const result = await runAxCommand('batch', ['bad.json'], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'NR_BATCH_INPUT_INVALID', status: 400 });
    });
  });

  describe('snapshot', () => {
    it('returns the model and doctor report without probing by default', async () => {
      const result = await runAxCommand('snapshot', [], dir);

      expect(result.exitCode).toBe(0);
      const data = parse(result.text).data;
      expect(data).toMatchObject({ model: { schema: 'nextrush.model.v1' } });
      expect(data).not.toHaveProperty('probes');
    });

    it('probes static GET routes with --probe-get', async () => {
      const result = await runAxCommand('snapshot', ['--probe-get'], dir);

      expect(parse(result.text).data).toMatchObject({
        probes: expect.arrayContaining([{ path: '/health', status: 200 }]) as unknown,
      });
    });
  });

  describe('static commands', () => {
    it('docs without an id lists capability ids', async () => {
      const result = await runAxCommand('docs', [], dir);

      expect(parse(result.text).data).toMatchObject({
        capabilities: expect.arrayContaining(['tree', 'trace', 'snapshot']) as unknown,
      });
    });

    it('docs <id> returns that capability contract and rejects unknown ids', async () => {
      const found = await runAxCommand('docs', ['tree'], dir);
      const missing = await runAxCommand('docs', ['nope'], dir);

      expect(parse(found.text).data).toMatchObject({ id: 'tree', schema: 'nextrush.capability.v1' });
      expect(missing.exitCode).toBe(1);
      expect(parse(missing.text).error).toMatchObject({ code: 'NR_CAPABILITY_NOT_FOUND', status: 404 });
    });

    it('schema lists the envelope schemas this CLI emits', async () => {
      const result = await runAxCommand('schema', [], dir);

      expect(parse(result.text).data).toMatchObject({
        schemas: expect.arrayContaining(['nextrush.cli.v1', 'nextrush.error.v1', 'nextrush.receipt.v1']) as unknown,
      });
    });

    it('search matches capabilities and app routes', async () => {
      const result = await runAxCommand('search', ['health'], dir);

      expect(parse(result.text).data).toMatchObject({
        matches: expect.arrayContaining([
          expect.objectContaining({ kind: 'route', method: 'GET', path: '/health' }),
        ]) as unknown,
      });
    });

    it('agent-init prints a manifest and writes no files', async () => {
      const before = readdirSync(dir).sort();

      const result = await runAxCommand('agent-init', [], dir);

      expect(result.exitCode).toBe(0);
      const data = parse(result.text).data;
      expect(data).toMatchObject({ entry: 'src/index.ts' });
      expect(JSON.stringify(data)).toContain('nextrush check');
      expect(readdirSync(dir).sort()).toEqual(before);
    });
  });

  describe('diff and check gates', () => {
    function initRepo(): void {
      writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
      git(dir, 'init', '-q', '-b', 'main');
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'base');
    }

    it('diff passes when the lockfile matches HEAD', async () => {
      initRepo();

      const result = await runAxCommand('diff', ['--base', 'HEAD'], dir);

      expect(result.exitCode).toBe(0);
      expect(parse(result.text).data).toMatchObject({
        schema: 'nextrush.diff.v1',
        base: 'HEAD',
        lockfile: { file: 'pnpm-lock.yaml', status: 'unchanged' },
      });
    });

    it('diff fails with NR_LOCKFILE_DIVERGED when the lockfile differs from HEAD', async () => {
      initRepo();
      writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\npackages: {}\n');

      const result = await runAxCommand('diff', ['--base', 'HEAD'], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'NR_LOCKFILE_DIVERGED', status: 409 });
    });

    it('diff reports NR_GIT_UNAVAILABLE outside a git repository', async () => {
      writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');

      const result = await runAxCommand('diff', ['--base', 'HEAD'], dir);

      expect(result.exitCode).toBe(1);
      expect(parse(result.text).error).toMatchObject({ code: 'NR_GIT_UNAVAILABLE', status: 422 });
    });

    it('check emits a nextrush.receipt.v1 gate that passes on a clean committed workspace', async () => {
      initRepo();

      const result = await runAxCommand('check', [], dir);

      expect(result.exitCode).toBe(0);
      expect(parse(result.text).data).toMatchObject({
        schema: 'nextrush.receipt.v1',
        ok: true,
        summary: { fail: 0 },
      });
    });

    it('check fails with a structured error carrying the receipt when the lockfile diverged', async () => {
      initRepo();
      writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\npackages: {}\n');

      const result = await runAxCommand('check', [], dir);

      expect(result.exitCode).toBe(1);
      const parsed = parse(result.text);
      expect(parsed.error).toMatchObject({ code: 'NR_CHECK_FAILED', status: 409 });
      expect(parsed.error).toHaveProperty('details');
    });
  });

  describe('DX and class-entry hardening', () => {
    beforeEach(() => {
      symlinkSync(resolve(process.cwd(), '../class'), join(dir, 'node_modules', '@nextrush', 'class'));
    });

    it('inspect works for a @Module class not named AppModule and keeps stdout clean without double-bootstrapping', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        MODULE_APP.replaceAll('AppModule', 'UsersModule').replace(
          'check() { return { ok: true }; }',
          "constructor() { globalThis.__axBootCount = (globalThis.__axBootCount ?? 0) + 1; console.log('module boot log'); }\n  check() { return { ok: true }; }\n  onShutdown() { console.log('module shutdown log'); }",
        ),
      );
      Reflect.deleteProperty(globalThis, '__axBootCount');
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

      try {
        const result = await runAxCommand('inspect', [], dir);

        expect(result.exitCode).toBe(0);
        const parsed = parse(result.text);
        expect(parsed).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'inspect' });
        expect(parsed.data?.modules).toEqual([expect.objectContaining({ name: 'UsersModule' })]);
        expect(logSpy).not.toHaveBeenCalled();
        expect(Reflect.get(globalThis, '__axBootCount')).toBe(1);
      } finally {
        logSpy.mockRestore();
        stderrSpy.mockRestore();
      }
    });

    it('resolves a zero-arg async factory that returns a RegisteredApplication across AX commands', async () => {
      writeFileSync(
        join(dir, 'src', 'index.ts'),
        `import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { registerModuleAsync } from '@nextrush/class';
${moduleDeclarations()}
export default async function createServer() {
  const app = createApp({ router: createRouter() });
  return registerModuleAsync(app, AppModule);
}
`,
      );

      const routes = parse((await runAxCommand('routes', [], dir)).text);
      expect(routes).toMatchObject({ ok: true, command: 'routes' });
      expect(JSON.stringify(routes.data)).toContain('/health');

      const req = parse((await runAxCommand('request', ['/health'], dir)).text);
      expect(req.data).toMatchObject({ schema: 'nextrush.trace.v1', status: 200, body: { ok: true } });

      const inspected = parse((await runAxCommand('inspect', [], dir)).text);
      expect(inspected).toMatchObject({ ok: true, command: 'inspect' });
      expect(inspected.data?.modules).toEqual([expect.objectContaining({ name: 'AppModule' })]);
    });

    it('accepts lowercase HTTP methods in explain and request', async () => {
      const explained = await runAxCommand('explain', ['get', '/health'], dir);
      expect(explained.exitCode).toBe(0);
      expect(parse(explained.text).data).toMatchObject({ method: 'GET', matched: true });

      const explainedPair = await runAxCommand('explain', ['get /health'], dir);
      expect(explainedPair.exitCode).toBe(0);
      expect(parse(explainedPair.text).data).toMatchObject({ method: 'GET', matched: true });

      const requested = await runAxCommand('request', ['get', '/health'], dir);
      expect(requested.exitCode).toBe(0);
      expect(parse(requested.text).data).toMatchObject({ method: 'GET', status: 200 });
    });

    it('allows searching by a route path or HTTP method token', async () => {
      const byPath = await runAxCommand('search', ['/health'], dir);
      expect(byPath.exitCode).toBe(0);
      const pathData = parse(byPath.text).data;
      expect(pathData).toMatchObject({ query: '/health', routesSearched: true });
      expect(pathData?.matches).toContainEqual({ kind: 'route', method: 'GET', path: '/health' });

      const byMethod = await runAxCommand('search', ['GET'], dir);
      expect(byMethod.exitCode).toBe(0);
      const methodData = parse(byMethod.text).data;
      expect(methodData).toMatchObject({ query: 'GET', routesSearched: true });
      expect(methodData?.matches).toContainEqual({ kind: 'route', method: 'GET', path: '/health' });
    });
  });

  it('rejects an unknown ax command name at the dispatcher boundary with CLI_USAGE', async () => {
    const result = await runAxCommand('bogus', [], dir);

    expect(result.exitCode).toBe(1);
    expect(parse(result.text).error).toMatchObject({ code: 'CLI_USAGE' });
  });
});
