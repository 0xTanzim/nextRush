import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

describe('@nextrush/dev bin', () => {
  it('declares a nextrush bin that exists and is executable JS', async () => {
    const pkgJsonUrl = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(await readFile(pkgJsonUrl, 'utf8')) as {
      readonly name?: unknown;
      readonly bin?: unknown;
    };

    expect(pkg.name).toBe('@nextrush/dev');
    expect(pkg.bin).toEqual({ nextrush: './bin/nextrush.js', 'nextrush-dev': './bin/nextrush-dev.js' });

    const binFileUrl = new URL('../../bin/nextrush.js', import.meta.url);

    await expect(access(binFileUrl, fsConstants.F_OK)).resolves.toBeUndefined();

    const firstLine = (await readFile(binFileUrl, 'utf8')).split('\n')[0] ?? '';
    expect(firstLine.trim()).toBe('#!/usr/bin/env node');
  });

  it('runs the published nextrush-dev bin without a missing dist export', async () => {
    const binPath = fileURLToPath(new URL('../../bin/nextrush-dev.js', import.meta.url));
    const result = await new Promise<{
      readonly code: number | null;
      readonly stdout: string;
      readonly stderr: string;
    }>((resolve, reject) => {
      const child = spawn(process.execPath, [binPath, '--help'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => {
        resolve({ code, stdout, stderr });
      });
    });

    expect(result.stderr).not.toContain("does not provide an export named 'devCli'");
    expect(result.code).toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('NextRush Dev Server');
  });
});
