import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { minimumNodeMajor, ProjectScanError, scanProject } from '../project/scan-project.js';
import { runDoctorEnv } from '../project/doctor-env.js';

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
}

describe('minimumNodeMajor', () => {
  it('extracts the minimum major from common engines ranges and rejects unparseable ones', () => {
    expect(minimumNodeMajor('>=24.0.0')).toBe(24);
    expect(minimumNodeMajor('^20.11.0')).toBe(20);
    expect(minimumNodeMajor('>=18 || >=20')).toBe(18);
    expect(minimumNodeMajor('lts/*')).toBeUndefined();
  });
});

describe('scanProject (nextrush.project.v1)', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nr-project-'));
    writeJson(join(root, 'package.json'), {
      name: 'fixture-app',
      version: '1.0.0',
      type: 'module',
      main: './dist/index.js',
      engines: { node: '>=24.0.0' },
      dependencies: { nextrush: '^4.4.0' },
    });
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    writeJson(join(root, 'tsconfig.json'), {
      compilerOptions: { strict: true, experimentalDecorators: true, emitDecoratorMetadata: true },
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('returns a clean nextrush.project.v1 model for an aligned workspace', () => {
    const model = scanProject(root, { runtimeNodeVersion: '24.1.0' });

    expect(model.schema).toBe('nextrush.project.v1');
    expect(model.rootDir).toBe(root);
    expect(model.packageManager).toBe('pnpm');
    expect(model.isEsmModule).toBe(true);
    expect(model.entrypoints).toEqual(['./dist/index.js']);
    expect(model.typescript).toEqual({
      configPath: join(root, 'tsconfig.json'),
      experimentalDecorators: true,
      emitDecoratorMetadata: true,
      strict: true,
    });
    expect(model.checks).toEqual([]);
  });

  it('hashes the lockfile deterministically and reports changes when it changes', () => {
    const first = scanProject(root, { runtimeNodeVersion: '24.1.0' });
    const again = scanProject(root, { runtimeNodeVersion: '24.1.0' });
    expect(first.lockfileHash).toMatch(/^[a-f0-9]{64}$/);
    expect(again.lockfileHash).toBe(first.lockfileHash);

    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n# drift\n');
    expect(scanProject(root, { runtimeNodeVersion: '24.1.0' }).lockfileHash).not.toBe(first.lockfileHash);
  });

  it('warns when package.json is not ESM', () => {
    writeJson(join(root, 'package.json'), { name: 'cjs-app', version: '1.0.0', engines: { node: '>=24.0.0' } });

    const model = scanProject(root, { runtimeNodeVersion: '24.1.0' });

    expect(model.isEsmModule).toBe(false);
    expect(model.checks).toEqual([
      expect.objectContaining({
        id: 'NR_PROJECT_ESM_REQUIRED',
        code: 'NR_PROJECT_ESM_REQUIRED',
        severity: 'warning',
        target: 'package.json',
        retryable: false,
      }),
    ]);
    expect(model.checks[0]?.fix).toContain('"type": "module"');
  });

  it('flags emitDecoratorMetadata without experimentalDecorators as an error', () => {
    writeJson(join(root, 'tsconfig.json'), { compilerOptions: { emitDecoratorMetadata: true } });

    const model = scanProject(root, { runtimeNodeVersion: '24.1.0' });

    expect(model.checks).toEqual([
      expect.objectContaining({ id: 'NR_PROJECT_DECORATOR_CONFIG', severity: 'error', target: 'tsconfig.json' }),
    ]);
  });

  describe('parameter decorator alignment', () => {
    const CONTROLLER_WITH_PARAM = `import { Controller, Get, Body } from '@nextrush/class';
@Controller('/users')
export class UsersController {
  @Get('/')
  create(@Body() payload: unknown) { return payload; }
}
`;

    beforeEach(() => {
      writeJson(join(root, 'tsconfig.json'), { compilerOptions: { strict: true } });
    });

    it('flags @Body-style parameter decorators in src when experimentalDecorators is off', () => {
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(join(root, 'src', 'users.controller.ts'), CONTROLLER_WITH_PARAM);

      const model = scanProject(root, { runtimeNodeVersion: '24.1.0' });

      expect(model.checks).toHaveLength(1);
      const [check] = model.checks;
      expect(check).toMatchObject({ id: 'NR_PROJECT_DECORATOR_CONFIG', severity: 'error', target: 'tsconfig.json' });
      expect(check?.message).toContain('src/users.controller.ts');
      expect(check?.fix).toContain('"experimentalDecorators": true');
    });

    it('accepts parameter decorators when experimentalDecorators is enabled', () => {
      writeJson(join(root, 'tsconfig.json'), { compilerOptions: { experimentalDecorators: true } });
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(join(root, 'src', 'users.controller.ts'), CONTROLLER_WITH_PARAM);

      expect(scanProject(root, { runtimeNodeVersion: '24.1.0' }).checks).toEqual([]);
    });

    it('ignores decorator-like names that only share a prefix with a parameter decorator', () => {
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(
        join(root, 'src', 'lookalikes.ts'),
        'class A { m(@Bodyguard() a: unknown, @Queryable() b: unknown, @BodyParser() c: unknown) {} }\n',
      );

      expect(scanProject(root, { runtimeNodeVersion: '24.1.0' }).checks).toEqual([]);
    });

    it('does not scan node_modules, dist, or dot-directories', () => {
      for (const dir of ['node_modules/vendor', 'dist', '.cache']) {
        mkdirSync(join(root, dir), { recursive: true });
        writeFileSync(join(root, dir, 'generated.ts'), CONTROLLER_WITH_PARAM);
      }

      expect(scanProject(root, { runtimeNodeVersion: '24.1.0' }).checks).toEqual([]);
    });

    it('reports an info check when the scan depth limit hides nested sources', () => {
      const deep = join(root, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i');
      mkdirSync(deep, { recursive: true });
      writeFileSync(join(deep, 'deep.controller.ts'), CONTROLLER_WITH_PARAM);

      const model = scanProject(root, { runtimeNodeVersion: '24.1.0' });

      expect(model.checks).toEqual([
        expect.objectContaining({ id: 'NR_PROJECT_SCAN_TRUNCATED', severity: 'info' }),
      ]);
    });

    it('applies the same rule when the project has no tsconfig.json', () => {
      rmSync(join(root, 'tsconfig.json'));
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(join(root, 'src', 'users.controller.ts'), CONTROLLER_WITH_PARAM);

      expect(scanProject(root, { runtimeNodeVersion: '24.1.0' }).checks).toEqual([
        expect.objectContaining({ id: 'NR_PROJECT_DECORATOR_CONFIG', target: 'tsconfig.json' }),
      ]);
    });
  });

  it('accepts tsconfig files that contain comments, as the existing decorator preflight does', () => {
    writeFileSync(
      join(root, 'tsconfig.json'),
      `{
        // tsc accepts comments here
        "compilerOptions": { /* block */ "experimentalDecorators": true, "emitDecoratorMetadata": true }
      }`,
    );

    const model = scanProject(root, { runtimeNodeVersion: '24.1.0' });

    expect(model.typescript?.emitDecoratorMetadata).toBe(true);
    expect(model.checks).toEqual([]);
  });

  it('diagnoses duplicate @nextrush/* copies with every installed version listed', () => {
    writeJson(join(root, 'node_modules', '@nextrush', 'core', 'package.json'), {
      name: '@nextrush/core',
      version: '4.4.0',
    });
    writeJson(join(root, 'node_modules', 'nextrush', 'node_modules', '@nextrush', 'core', 'package.json'), {
      name: '@nextrush/core',
      version: '4.3.0',
    });

    const model = scanProject(root, { runtimeNodeVersion: '24.1.0' });

    expect(model.installedPackages).toEqual([
      { name: '@nextrush/core', version: '4.4.0', duplicateVersions: ['4.3.0', '4.4.0'] },
    ]);
    expect(model.checks).toEqual([
      expect.objectContaining({
        id: 'NR_PROJECT_DUPLICATE_PACKAGE',
        code: 'NR_PROJECT_DUPLICATE_PACKAGE',
        severity: 'error',
        target: '@nextrush/core',
      }),
    ]);
    expect(model.checks[0]?.message).toContain('4.3.0');
    expect(model.checks[0]?.message).toContain('4.4.0');
  });

  it('reports a runtime engine mismatch with the required and actual Node major', () => {
    const model = scanProject(root, { runtimeNodeVersion: '22.11.0' });

    expect(model.checks).toEqual([
      expect.objectContaining({
        id: 'NR_PROJECT_ENGINE_MISMATCH',
        severity: 'error',
        target: 'engines.node',
      }),
    ]);
    expect(model.checks[0]?.message).toContain('>=24.0.0');
    expect(model.checks[0]?.message).toContain('22.11.0');
  });

  it('marks the lockfile absent without guessing a hash when none exists', () => {
    rmSync(join(root, 'pnpm-lock.yaml'));

    const model = scanProject(root, { runtimeNodeVersion: '24.1.0' });

    expect(model.packageManager).toBe('unknown');
    expect(model.lockfileHash).toBeUndefined();
    expect(model.checks).toEqual([
      expect.objectContaining({ id: 'NR_PROJECT_NO_LOCKFILE', severity: 'warning' }),
    ]);
  });

  it('fails closed with NR_PROJECT_NOT_FOUND when there is no package.json', () => {
    rmSync(join(root, 'package.json'));

    expect(() => scanProject(root, { runtimeNodeVersion: '24.1.0' })).toThrow(ProjectScanError);
    try {
      scanProject(root, { runtimeNodeVersion: '24.1.0' });
    } catch (err) {
      expect(err).toBeInstanceOf(ProjectScanError);
      expect((err as ProjectScanError).code).toBe('NR_PROJECT_NOT_FOUND');
    }
  });
});

describe('runDoctorEnv', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nr-doctor-env-'));
    writeJson(join(root, 'package.json'), {
      name: 'fixture-app',
      type: 'module',
      engines: { node: '>=24.0.0' },
    });
    writeFileSync(join(root, 'package-lock.json'), '{}\n');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('exits 0 with an ok nextrush.cli.v1 envelope when the workspace is clean', () => {
    const result = runDoctorEnv({ rootDir: root, runtimeNodeVersion: '24.1.0' });

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      schema: 'nextrush.cli.v1',
      ok: true,
      command: 'doctor --env',
      data: { schema: 'nextrush.project.v1', packageManager: 'npm' },
    });
  });

  it('exits 1 with a nextrush.error.v1 failure carrying the first error code, fix, and all checks', () => {
    const result = runDoctorEnv({ rootDir: root, runtimeNodeVersion: '20.0.0' });

    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      schema: 'nextrush.cli.v1',
      ok: false,
      command: 'doctor --env',
      error: {
        schema: 'nextrush.error.v1',
        code: 'NR_PROJECT_ENGINE_MISMATCH',
        status: 422,
        details: {
          checks: [expect.objectContaining({ id: 'NR_PROJECT_ENGINE_MISMATCH', severity: 'error' })],
        },
      },
    });
    expect(result.envelope.ok).toBe(false);
  });

  it('keeps warnings in a passing envelope so they do not fail the gate', () => {
    rmSync(join(root, 'package-lock.json'));

    const result = runDoctorEnv({ rootDir: root, runtimeNodeVersion: '24.1.0' });

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({ ok: true, data: { checks: [expect.objectContaining({ severity: 'warning' })] } });
  });

  it('returns a structured nextrush.error.v1 failure with exit 1 when the root is missing', () => {
    const result = runDoctorEnv({ rootDir: join(root, 'does-not-exist'), runtimeNodeVersion: '24.1.0' });

    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      schema: 'nextrush.cli.v1',
      ok: false,
      command: 'doctor --env',
      error: { schema: 'nextrush.error.v1', code: 'NR_PROJECT_NOT_FOUND', status: 404 },
    });
  });

  it('returns NR_PROJECT_INVALID_PACKAGE_JSON instead of throwing when package.json is malformed JSON', () => {
    writeFileSync(join(root, 'package.json'), '{ invalid json');

    const result = runDoctorEnv({ rootDir: root, runtimeNodeVersion: '24.1.0' });

    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      schema: 'nextrush.cli.v1',
      ok: false,
      command: 'doctor --env',
      error: { schema: 'nextrush.error.v1', code: 'NR_PROJECT_INVALID_PACKAGE_JSON', status: 422 },
    });
  });
});
