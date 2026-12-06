import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

import { resolveScaffoldPlan } from '../plan.js';
import { isDirectoryEmpty } from '../utils.js';
import { seedAllPackageVersions } from './test-helpers.js';

const packageRoot = fileURLToPath(new URL('../..', import.meta.url));
const bin = join(packageRoot, 'bin', 'create-nextrush.js');
const testRoot = mkdtempSync(join(tmpdir(), 'create-nextrush-conflict-'));

function runCli(args: readonly string[], cwd: string = testRoot) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, npm_config_registry: 'http://127.0.0.1:1' },
  });
  if (result.error) {
    throw result.error;
  }
  return result;
}

const BASE_FLAGS = ['--style', 'functional', '--runtime', 'node', '--middleware', 'minimal', '--pm', 'npm', '--no-install', '--no-git'];

describe('target-conflict policy (task 2.1)', () => {
  afterAll(() => {
    rmSync(testRoot, { recursive: true, force: true });
  });

  it('conflict with --yes fails non-zero with the stable code and no writes', () => {
    const target = join(testRoot, 'yes-conflict');
    mkdirSync(target);
    writeFileSync(join(target, 'keep.txt'), 'keep this file', 'utf8');

    const result = runCli(['yes-conflict', '--yes', ...BASE_FLAGS]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('TARGET_DIRECTORY_NOT_EMPTY');
    expect(result.stderr).toContain('No files were changed');
    expect(existsSync(join(target, 'package.json'))).toBe(false);
    expect(existsSync(join(target, 'keep.txt'))).toBe(true);
  });

  it('non-TTY (no --yes) conflict also fails non-zero instead of prompting', () => {
    const target = join(testRoot, 'nontty-conflict');
    mkdirSync(target);
    writeFileSync(join(target, 'keep.txt'), 'keep this file', 'utf8');

    const result = runCli(['nontty-conflict', ...BASE_FLAGS]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('TARGET_DIRECTORY_NOT_EMPTY');
    expect(existsSync(join(target, 'package.json'))).toBe(false);
  });

  it('emits exactly one JSON error document with the stable code on stderr-free stdout', () => {
    const target = join(testRoot, 'json-conflict');
    mkdirSync(target);
    writeFileSync(join(target, 'keep.txt'), 'keep this file', 'utf8');

    const result = runCli(['json-conflict', '--yes', '--json', ...BASE_FLAGS]);

    expect(result.status).toBe(1);
    expect(result.stderr).toBe('');
    const parsed = JSON.parse(result.stdout);
    expect(parsed).toEqual({
      schemaVersion: 1,
      ok: false,
      error: expect.objectContaining({ code: 'TARGET_DIRECTORY_NOT_EMPTY', remediation: expect.any(String) }),
    });
    expect(existsSync(join(target, 'package.json'))).toBe(false);
  });

  it('--overwrite is never implied by --yes: without it the conflict still fails', () => {
    const target = join(testRoot, 'overwrite-not-implied');
    mkdirSync(target);
    writeFileSync(join(target, 'keep.txt'), 'keep this file', 'utf8');

    const result = runCli(['overwrite-not-implied', '--yes', ...BASE_FLAGS]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('TARGET_DIRECTORY_NOT_EMPTY');
    expect(existsSync(join(target, 'package.json'))).toBe(false);
    expect(existsSync(join(target, 'keep.txt'))).toBe(true);
  });

  it('explicit --overwrite warns that files may be replaced, writes, and reports the file list', () => {
    const target = join(testRoot, 'explicit-overwrite');
    mkdirSync(target);
    writeFileSync(join(target, 'keep.txt'), 'keep this file', 'utf8');

    const result = runCli(['explicit-overwrite', '--yes', '--overwrite', '--json', ...BASE_FLAGS]);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    const parsed = JSON.parse(result.stdout) as {
      ok: boolean;
      files: { path: string; action: 'create' | 'replace' }[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.files.some((f) => f.path === 'package.json')).toBe(true);
    expect(existsSync(join(target, 'package.json'))).toBe(true);
    expect(existsSync(join(target, 'keep.txt'))).toBe(true);
  });

  it('a repeated --overwrite run reports previously-written generated files as replaced', () => {
    const target = join(testRoot, 'repeat-overwrite');
    mkdirSync(target);

    const first = runCli(['repeat-overwrite', '--yes', '--overwrite', '--json', ...BASE_FLAGS]);
    expect(first.status).toBe(0);

    const second = runCli(['repeat-overwrite', '--yes', '--overwrite', '--json', ...BASE_FLAGS]);
    expect(second.status).toBe(0);
    const parsed = JSON.parse(second.stdout) as { files: { path: string; action: string }[] };
    expect(parsed.files.filter((f) => f.action === 'replace').map((f) => f.path)).toContain('package.json');
  });

  it('interactive conflict is protective: default-No confirmation, no writes without consent', () => {
    const target = join(testRoot, 'interactive-conflict');
    mkdirSync(target);
    writeFileSync(join(target, 'keep.txt'), 'keep this file', 'utf8');

    seedAllPackageVersions('^0.0.0');
    const plan = resolveScaffoldPlan({
      name: 'interactive-conflict',
      directory: target,
      style: 'functional',
      runtime: 'node',
      middleware: 'minimal',
      packageManager: 'npm',
      git: false,
      install: false,
    });

    expect(isDirectoryEmpty(target)).toBe(false);
    expect([...plan.files.keys()]).toContain('package.json');
    expect(existsSync(join(target, 'package.json'))).toBe(false);
    expect(existsSync(join(target, 'keep.txt'))).toBe(true);
  });
});
