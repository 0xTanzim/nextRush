import { afterEach, describe, expect, it, vi } from 'vitest';
import { cli } from '../cli.js';
import { buildCli, devCli } from '../commands/index.js';
import * as runtime from '../runtime/index.js';
import { isRecord } from '../utils/guards.js';

describe('Adversarial overhaul — @nextrush/dev CLI contracts, guards & arg parsing (AO-15, AO-16, AO-19)', () => {
  afterEach(() => {
    process.exitCode = 0;
    vi.restoreAllMocks();
  });

  it('AO-15: consolidated isRecord rejects arrays, null, and primitives while accepting plain objects', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord([1, 2])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord('str')).toBe(false);
    expect(isRecord(42)).toBe(false);
  });

  it('AO-16a: resets stale process.exitCode across sequential in-process cli() calls', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const errCode = await cli(['not-a-real-command']);
    expect(errCode).toBe(1);

    const helpCode = await cli(['dev', '--help']);
    expect(helpCode).toBe(0);
    expect(process.exitCode).toBe(0);
  });

  it('AO-16b: does not hijack -h when passed as a value to a value-taking flag like --body', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const stdoutChunks: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const code = await cli(['request', 'POST', '/echo', '--body', '-h', '--entry', '/nonexistent-ao16-entry.ts']);
    const consoleOut = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(consoleOut).not.toContain('Usage: nextrush request');
    expect(code).toBe(1);
    expect(stdoutChunks.join('')).toContain('NR_ENTRY_NOT_FOUND');
  });

  it('AO-16c: omits ANSI escape sequences from printHelp when NO_COLOR=1', async () => {
    const prevNoColor = process.env.NO_COLOR;
    process.env.NO_COLOR = '1';
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      lines.push(args.join(' '));
    });

    try {
      const code = await cli(['--help']);
      expect(code).toBe(0);
      const output = lines.join('\n');
      expect(output).toContain('NextRush CLI');
      expect(output).not.toContain('\x1b[');
    } finally {
      if (prevNoColor === undefined) delete process.env.NO_COLOR;
      else process.env.NO_COLOR = prevNoColor;
    }
  });

  it('AO-19: devCli and buildCli reject unknown flags with exit code 1 (real ESM test)', async () => {
    const exitSpy = vi.spyOn(runtime, 'exitProcess').mockImplementation((code?: number) => {
      throw new Error(`EXIT:${String(code)}`);
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(devCli(['--unknown-flag'])).rejects.toThrow('EXIT:1');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy.mock.calls.flat().join(' ')).toMatch(/unknown/i);

    exitSpy.mockClear();
    errorSpy.mockClear();

    await expect(buildCli(['--badFlag'])).rejects.toThrow('EXIT:1');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy.mock.calls.flat().join(' ')).toMatch(/unknown/i);
  });
});
