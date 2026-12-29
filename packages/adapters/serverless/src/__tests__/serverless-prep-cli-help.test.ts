import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const binPath = fileURLToPath(new URL('../../bin/nextrush-serverless-prep.js', import.meta.url));

describe('nextrush-serverless-prep --help', () => {
  let testDir: string;

  beforeEach(() => {
    testDir = join(tmpdir(), `nextrush-serverless-prep-help-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('prints usage and writes no files when invoked with --help', async () => {
    const { stdout, stderr } = await execFileAsync(process.execPath, [binPath, '--help'], {
      cwd: testDir,
    });
    const output = `${stdout}${stderr}`;

    expect(output).toContain('nextrush-serverless-prep');
    expect(output.toLowerCase()).toContain('usage');
    expect(existsSync(join(testDir, '--help'))).toBe(false);
    expect(readdirSync(testDir)).toEqual([]);
  });

  it('prints usage and writes no files when invoked with -h', async () => {
    const { stdout, stderr } = await execFileAsync(process.execPath, [binPath, '-h'], {
      cwd: testDir,
    });
    const output = `${stdout}${stderr}`;

    expect(output).toContain('nextrush-serverless-prep');
    expect(output.toLowerCase()).toContain('usage');
    expect(existsSync(join(testDir, '-h'))).toBe(false);
    expect(readdirSync(testDir)).toEqual([]);
  });
});
