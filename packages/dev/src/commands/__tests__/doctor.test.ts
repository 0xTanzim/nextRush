import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runDoctorCommand } from '../doctor.js';

describe('nextrush doctor command', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nr-doctor-cmd-'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }));
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('runs the app doctor for bare doctor and reports a missing default entry as NR_ENTRY_NOT_FOUND', async () => {
    const result = await runDoctorCommand([], root);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.text)).toMatchObject({
      schema: 'nextrush.cli.v1',
      ok: false,
      command: 'doctor',
      error: { schema: 'nextrush.error.v1', code: 'NR_ENTRY_NOT_FOUND', status: 404 },
    });
  });

  it('emits the JSON project model by default for --env and exits 0 on a clean project', async () => {
    const result = await runDoctorCommand(['--env'], root);

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.text)).toMatchObject({
      schema: 'nextrush.cli.v1',
      ok: true,
      command: 'doctor --env',
      data: { schema: 'nextrush.project.v1', rootDir: root, packageManager: 'pnpm' },
    });
  });

  it('switches to human output only with --plain', async () => {
    const result = await runDoctorCommand(['--env', '--plain'], root);

    expect(result.exitCode).toBe(0);
    expect(result.text.startsWith('NextRush project: ')).toBe(true);
    expect(() => {
      JSON.parse(result.text);
    }).toThrow();
  });

  it('uses an explicit directory argument instead of the current working directory', async () => {
    const result = await runDoctorCommand(['--env', root], '/definitely/not/here');

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.text)).toMatchObject({ ok: true, data: { rootDir: root } });
  });

  it('returns NR_PROJECT_NOT_FOUND as a structured failure with exit 1 for a missing directory', async () => {
    const result = await runDoctorCommand(['--env', join(root, 'missing')], root);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.text)).toMatchObject({
      ok: false,
      error: { code: 'NR_PROJECT_NOT_FOUND', status: 404 },
    });
  });

  it('respects --plain on bare app doctor instead of stripping it before dispatch', async () => {
    const result = await runDoctorCommand(['--plain'], root);

    expect(result.exitCode).toBe(1);
    expect(result.text).not.toContain('nextrush.cli.v1');
    expect(result.text).toContain('NR_ENTRY_NOT_FOUND');
    expect(() => {
      JSON.parse(result.text);
    }).toThrow();
  });
});
