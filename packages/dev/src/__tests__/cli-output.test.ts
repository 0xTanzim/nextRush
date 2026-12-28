import { afterEach, describe, expect, it } from 'vitest';
import {
  cliError,
  extractOutputMode,
  failureEnvelope,
  renderCliOutput,
  successEnvelope,
  toCliErrorEnvelope,
} from '../output/cli-output.js';

describe('extractOutputMode', () => {
  it('defaults to JSON and strips only the --plain opt-out flag', () => {
    expect(extractOutputMode(['src/app.ts', '--port', '3000'])).toEqual({
      plain: false,
      args: ['src/app.ts', '--port', '3000'],
    });
    expect(extractOutputMode(['--plain', 'src/app.ts'])).toEqual({
      plain: true,
      args: ['src/app.ts'],
    });
  });

  it('does not treat --json as a mode switch because JSON is already the default', () => {
    expect(extractOutputMode(['--json'])).toEqual({ plain: false, args: ['--json'] });
  });
});

describe('success and failure envelopes', () => {
  it('wraps data in the nextrush.cli.v1 success envelope with the command name', () => {
    expect(successEnvelope('routes', { count: 2 })).toEqual({
      schema: 'nextrush.cli.v1',
      ok: true,
      command: 'routes',
      data: { count: 2 },
    });
  });

  it('wraps a nextrush.error.v1 payload in the nextrush.cli.v1 failure envelope', () => {
    const envelope = failureEnvelope(
      'check',
      cliError('CLI_USAGE', 'Unknown flag --bogus', { status: 400, fix: 'Remove --bogus' }),
    );
    expect(envelope).toEqual({
      schema: 'nextrush.cli.v1',
      ok: false,
      command: 'check',
      error: {
        schema: 'nextrush.error.v1',
        error: 'CLI_USAGE',
        code: 'CLI_USAGE',
        message: 'Unknown flag --bogus',
        status: 400,
        fix: 'Remove --bogus',
      },
    });
  });
});

describe('renderCliOutput', () => {
  const originalIsTTY = process.stdout.isTTY;

  afterEach(() => {
    Object.defineProperty(process.stdout, 'isTTY', { value: originalIsTTY, configurable: true });
  });

  it('emits parseable JSON even when stdout is a TTY', () => {
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
    const out = renderCliOutput(successEnvelope('tree', { routes: [] }), { plain: false });
    expect(JSON.parse(out)).toEqual({
      schema: 'nextrush.cli.v1',
      ok: true,
      command: 'tree',
      data: { routes: [] },
    });
    expect(out.endsWith('\n')).toBe(true);
  });

  it('emits identical JSON whether stdout is a TTY or a pipe', () => {
    const envelope = successEnvelope('doctor', { checks: [] });
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
    const tty = renderCliOutput(envelope, { plain: false });
    Object.defineProperty(process.stdout, 'isTTY', { value: undefined, configurable: true });
    const pipe = renderCliOutput(envelope, { plain: false });
    expect(tty).toBe(pipe);
  });

  it('emits the default envelope as one compact line to keep agent context small', () => {
    const envelope = successEnvelope('tree', { routes: [{ method: 'GET', path: '/' }] });
    expect(renderCliOutput(envelope, { plain: false })).toBe(`${JSON.stringify(envelope)}\n`);
  });

  it('uses the human renderer only when --plain is set', () => {
    const envelope = successEnvelope('routes', { count: 2 });
    const human = (data: unknown) => `routes: ${String((data as { count: number }).count)}`;
    expect(renderCliOutput(envelope, { plain: true, human })).toBe('routes: 2\n');
    expect(JSON.parse(renderCliOutput(envelope, { plain: false, human }))).toMatchObject({
      ok: true,
      data: { count: 2 },
    });
  });

  it('renders plain data as a key-value outline when no human renderer is given', () => {
    const envelope = successEnvelope('routes', {
      count: 1,
      routes: [{ method: 'GET', path: '/health' }],
      app: { name: 'demo', ready: true },
      tags: [],
    });
    expect(renderCliOutput(envelope, { plain: true })).toBe(
      'count: 1\nroutes:\n  - method: GET\n    path: /health\napp:\n  name: demo\n  ready: true\ntags: []\n',
    );
  });

  it('keeps multi-line string values readable inside the outline', () => {
    const envelope = successEnvelope('inspect', { diagram: 'flowchart TD\nA-->B' });
    expect(renderCliOutput(envelope, { plain: true })).toBe('diagram:\n  flowchart TD\n  A-->B\n');
  });

  it('prints null, scalars, empty strings, and empty objects without [object Object]', () => {
    const envelope = successEnvelope('context', { nothing: null, list: ['a', 2], empty: '', meta: {} });
    expect(renderCliOutput(envelope, { plain: true })).toBe('nothing: null\nlist:\n  - a\n  - 2\nempty: ""\nmeta: {}\n');
  });

  it('renders plain failures with the code, message, and fix line', () => {
    const envelope = failureEnvelope('check', cliError('CLI_USAGE', 'Bad flag', { status: 400, fix: 'Drop it' }));
    expect(renderCliOutput(envelope, { plain: true })).toBe('error [CLI_USAGE]: Bad flag\nfix: Drop it\n');
  });
});

describe('toCliErrorEnvelope', () => {
  it('maps an Error to a nextrush.error.v1 envelope without leaking stack traces', () => {
    const err = new Error('boom');
    const envelope = toCliErrorEnvelope(err);
    expect(envelope).toEqual({
      schema: 'nextrush.error.v1',
      error: 'CLI_COMMAND_FAILED',
      code: 'CLI_COMMAND_FAILED',
      message: 'boom',
      status: 500,
    });
    expect(JSON.stringify(envelope)).not.toContain('at ');
  });

  it('keeps the message of a thrown primitive instead of emitting [object Object]', () => {
    expect(toCliErrorEnvelope('plain string').message).toBe('plain string');
    expect(toCliErrorEnvelope({ notAnError: true }).message).toBe('Non-Error value thrown');
  });
});
