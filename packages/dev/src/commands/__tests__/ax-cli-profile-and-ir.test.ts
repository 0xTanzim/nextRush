import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAxArgs } from '../ax-args.js';
import { runAxCommand } from '../ax-commands.js';

const tempDirs: string[] = [];
const repoRoot = resolve(import.meta.dirname, '../../../../..');

const LEAN_APP = `import { createApp, createRouter } from 'nextrush';
export const app = createApp();
const router = createRouter();
router.get('/health', (ctx) => ctx.json({ status: 'ok' }));
router.get('/items', (ctx) => ctx.json({ items: [1, 2, 3] }));
app.route('/', router);
`;

const WEBHOOK_APP = `import { createApp } from 'nextrush';
import { tagSecurityCapabilities, tagStageEffects } from '@nextrush/shared/executor';
import { StageEffects } from '@nextrush/types';
export const app = createApp();
const rawBody = tagStageEffects(async (_ctx, next) => next(), StageEffects.READS_BODY);
const verifyHmac = tagSecurityCapabilities(async (_ctx, next) => next(), ['webhook-hmac']);
app.post('/hooks/stripe', { authPolicy: 'webhook-hmac' }, rawBody, verifyHmac, (ctx) => ctx.json({ received: true }));
app.post('/users', { authPolicy: 'public' }, (ctx) => ctx.json({ created: true }, 201));
`;

const UNAUTHENTICATED_MUTATION_APP = `import { createApp } from 'nextrush';
export const app = createApp();
app.post('/orders', (ctx) => ctx.json({ created: true }, 201));
`;

const STRUCTURAL_ERROR_APP = `import { createApp } from 'nextrush';
export const app = createApp({ env: 'production' });
app.get('/health', (ctx) => ctx.json({ status: 'ok' }));
`;

function makeFixtureApp(entrySource: string = LEAN_APP): string {
  const dir = mkdtempSync(join(tmpdir(), 'nr-wave3-cli-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'wave3-cli', type: 'module' }));
  writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  writeFileSync(join(dir, '.gitignore'), 'node_modules\n.nextrush\n');
  mkdirSync(join(dir, 'node_modules', '@nextrush'), { recursive: true });
  symlinkSync(join(repoRoot, 'packages', 'nextrush'), join(dir, 'node_modules', 'nextrush'), 'dir');
  symlinkSync(join(repoRoot, 'packages', 'core'), join(dir, 'node_modules', '@nextrush', 'core'), 'dir');
  symlinkSync(join(repoRoot, 'packages', 'router'), join(dir, 'node_modules', '@nextrush', 'router'), 'dir');
  symlinkSync(join(repoRoot, 'packages', 'shared'), join(dir, 'node_modules', '@nextrush', 'shared'), 'dir');
  symlinkSync(join(repoRoot, 'packages', 'types'), join(dir, 'node_modules', '@nextrush', 'types'), 'dir');
  writeFileSync(join(dir, 'src', 'index.ts'), entrySource);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@nextrush.dev'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'NextRush Test'], { cwd: dir });
  execFileSync('git', ['add', 'package.json', 'pnpm-lock.yaml', '.gitignore', 'src/index.ts'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: dir });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

interface Envelope {
  readonly ok: boolean;
  readonly command?: string;
  readonly data?: Record<string, unknown>;
  readonly error?: { readonly code: string; readonly message?: string };
}

function parse(text: string): Envelope {
  return JSON.parse(text) as Envelope;
}

describe('@nextrush/dev Wave 3 CLI surface', () => {
  it('rejects an invalid --profile value with CLI_USAGE', () => {
    const parsed = parseAxArgs(['--profile', 'foo']);
    expect('schema' in parsed).toBe(true);
    if (!('schema' in parsed)) return;
    expect(parsed.code).toBe('CLI_USAGE');
    expect(parsed.message).toContain('--profile must be one of: strict-api, public-webhook, internal-service');
  });

  it('parses --profile and --ir into AxArgs', () => {
    const parsed = parseAxArgs(['--profile', 'public-webhook', '--ir']);
    expect('schema' in parsed).toBe(false);
    if ('schema' in parsed) return;
    expect(parsed.profile).toBe('public-webhook');
    expect(parsed.ir).toBe(true);
  });

  it('inspect --ir emits nextrush.compiler-report.v1 with hashes, stages, and skipped optimizations', async () => {
    const dir = makeFixtureApp();

    const result = await runAxCommand('inspect', ['--ir'], dir);

    expect(result.exitCode).toBe(0);
    const env = parse(result.text);
    expect(env.ok).toBe(true);
    expect(env.data?.schema).toBe('nextrush.compiler-report.v1');
    expect(typeof env.data?.semanticHash).toBe('string');
    expect(typeof env.data?.planHash).toBe('string');
    expect(typeof env.data?.compilerVersion).toBe('number');
    const routes = env.data?.routes as
      | { method: string; pattern: string; stages: unknown[]; skippedOptimizations: unknown[] }[]
      | undefined;
    expect(routes?.some((r) => r.method === 'GET' && r.pattern === '/health')).toBe(true);
    expect(Array.isArray(routes?.[0]?.stages)).toBe(true);
    expect(Array.isArray(routes?.[0]?.skippedOptimizations)).toBe(true);
  }, 30_000);

  it('inspect --ir without --strict keeps exit 0 when only advisory compiler diagnostics exist', async () => {
    const dir = makeFixtureApp(`import { createApp, createRouter } from 'nextrush';
export const app = createApp();
const router = createRouter();
router.get('/files/*', (ctx) => ctx.json({ wildcard: true }));
router.get('/files/readme', (ctx) => ctx.json({ readme: true }));
app.route('/', router);
`);

    const parsed = await runAxCommand('inspect', ['--ir'], dir);
    const env = parse(parsed.text);
    expect(env.data?.schema).toBe('nextrush.compiler-report.v1');
    const diagnostics = (env.data?.diagnostics ?? []) as { severity: string }[];
    const advisoryOnly = diagnostics.every((d) => d.severity !== 'error');
    expect(parsed.exitCode).toBe(advisoryOnly ? 0 : 1);
  }, 30_000);

  it('inspect --ir emits the compiler report for a @Module class entry', async () => {
    const dir = makeFixtureApp(`import { Module, Service, defineController } from 'nextrush/class';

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
`);
    symlinkSync(join(repoRoot, 'packages', 'class'), join(dir, 'node_modules', '@nextrush', 'class'), 'dir');

    const result = await runAxCommand('inspect', ['--ir'], dir);

    expect(result.exitCode).toBe(0);
    const env = parse(result.text);
    expect(env.data?.schema).toBe('nextrush.compiler-report.v1');
  }, 30_000);

  it('doctor --profile public-webhook leaves HMAC webhook and public routes without body-before-auth or unauthenticated-mutation warnings', async () => {
    const dir = makeFixtureApp(WEBHOOK_APP);

    const publicWebhook = parse((await runAxCommand('doctor', ['--profile', 'public-webhook'], dir)).text);
    const codes = ((publicWebhook.data?.checks ?? []) as { code: string }[]).map((c) => c.code);
    expect(codes).not.toContain('NR_SEC_UNAUTHENTICATED_MUTATION');
    expect(codes).not.toContain('NR_SEC_BODY_BEFORE_AUTH');
  }, 30_000);

  it('doctor --strict promotes policy warnings to errors and exits 1 while the advisory run stays warning-only', async () => {
    const dir = makeFixtureApp(UNAUTHENTICATED_MUTATION_APP);

    const advisory = await runAxCommand('doctor', [], dir);
    const advisoryCodes = ((parse(advisory.text).data?.checks ?? []) as { code: string; severity: string }[]).filter(
      (c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION',
    );
    expect(advisoryCodes.length).toBeGreaterThan(0);
    expect(advisoryCodes.every((c) => c.severity === 'warning')).toBe(true);

    const strict = await runAxCommand('doctor', ['--strict'], dir);
    expect(strict.exitCode).toBe(1);
    const strictCodes = ((parse(strict.text).data?.checks ?? []) as { code: string; severity: string }[]).filter(
      (c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION',
    );
    expect(strictCodes.length).toBeGreaterThan(0);
    expect(strictCodes.every((c) => c.severity === 'error')).toBe(true);
  }, 30_000);

  it('check stays green on advisory policy warnings, fails under --strict, and still fails on structural errors', async () => {
    const dir = makeFixtureApp(UNAUTHENTICATED_MUTATION_APP);

    const advisory = await runAxCommand('check', [], dir);
    expect(advisory.exitCode).toBe(0);
    const receipt = parse(advisory.text);
    expect(receipt.ok).toBe(true);
    const stages = receipt.data?.stages as { doctor: { status: string; warnings?: string[] } };
    expect(stages.doctor.status).toBe('PASS');
    expect((stages.doctor.warnings ?? []).some((w) => w.includes('NR_SEC_UNAUTHENTICATED_MUTATION'))).toBe(true);

    const strictRun = await runAxCommand('check', ['--strict'], dir);
    expect(strictRun.exitCode).toBe(1);
    expect(parse(strictRun.text).error?.code).toBe('NR_CHECK_FAILED');

    const brokenDir = makeFixtureApp(STRUCTURAL_ERROR_APP);
    const structural = await runAxCommand('check', [], brokenDir);
    expect(structural.exitCode).toBe(1);
    expect(parse(structural.text).error?.code).toBe('NR_CHECK_FAILED');
  }, 60_000);

  it('classifies a new onion middleware on a lean route as perf-tier-regression in snapshot diff', async () => {
    const dir = makeFixtureApp();
    const leanEntry = join(dir, 'src', 'lean.ts');
    const onionEntry = join(dir, 'src', 'onion.ts');
    writeFileSync(
      leanEntry,
      `import { createApp, createRouter } from 'nextrush';
export const app = createApp();
const router = createRouter();
router.get('/health', (ctx) => ctx.json({ status: 'ok' }));
router.get('/items', (ctx) => ctx.json({ items: [1, 2, 3] }));
app.route('/', router);
`,
    );
    writeFileSync(
      onionEntry,
      `import { createApp, createRouter } from 'nextrush';
export const app = createApp();
const router = createRouter();
async function traced(ctx, next) {
  ctx.header('x-traced', '1');
  await next();
}
router.get('/health', traced, (ctx) => ctx.json({ status: 'ok' }));
router.get('/items', (ctx) => ctx.json({ items: [1, 2, 3] }));
app.route('/', router);
`,
    );

    const before = await runAxCommand('snapshot', [leanEntry], dir);
    expect(before.exitCode).toBe(0);
    const beforePath = join(dir, 'before.json');
    writeFileSync(beforePath, before.text);

    const after = await runAxCommand('snapshot', [onionEntry], dir);
    expect(after.exitCode).toBe(0);
    const afterPath = join(dir, 'after.json');
    writeFileSync(afterPath, after.text);

    const diff = await runAxCommand('diff', [beforePath, afterPath], dir);
    expect(diff.exitCode).toBe(0);
    const deltas = ((parse(diff.text).data?.deltas ?? []) as { category: string; route: string }[]);
    expect(deltas.some((d) => d.route === 'GET /health' && d.category === 'perf-tier-regression')).toBe(true);
  }, 60_000);

  it('doctor --strict exits 1 on non-security doctor warnings while advisory doctor exits 0', async () => {
    const dir = makeFixtureApp(`import { createApp, createRouter } from 'nextrush';
export const app = createApp();
const router = createRouter();
router.get('/health', (ctx) => ctx.json({ ok: true }));
app.route('/', router);
app.addIrPass({
  name: 'advisory-warn',
  order: 1,
  phase: 'analyze',
  apply: () => ({
    diagnostics: [{ code: 'CUSTOM_WARN', severity: 'warning', message: 'advisory warning' }],
  }),
});
`);

    const advisory = await runAxCommand('doctor', [], dir);
    expect(advisory.exitCode).toBe(0);
    const checks = (parse(advisory.text).data?.checks ?? []) as { code: string; severity: string }[];
    expect(checks.some((c) => c.code === 'CUSTOM_WARN' && c.severity === 'warning')).toBe(true);

    const strict = await runAxCommand('doctor', ['--strict'], dir);
    expect(strict.exitCode).toBe(1);
  }, 30_000);
});
