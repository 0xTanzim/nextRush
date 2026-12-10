import { existsSync } from 'node:fs';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';

export const HTTP_METHODS: readonly string[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'QUERY',
];

const ENTRY_PATTERN = /\.[cm]?[jt]sx?$/;
const PATH_PATTERN = /^(\/|https?:\/\/)/;
const SHORT_ALIASES: Readonly<Record<string, string>> = {
  '-X': '--method',
  '-H': '--header',
  '-d': '--body',
};
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--entry',
  '--method',
  '--path',
  '--header',
  '--body',
  '--base',
  '--prefix',
  '--max-routes',
  '--include',
  '--category',
  '--state',
  '--max-body-bytes',
  '--max-events',
  '--timeout',
  '--runtime',
  '--route',
  '--module',
  '--error-code',
  '--max-tokens',
]);
const BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  '--plain',
  '--strict',
  '--probe-get',
  '--trace',
  '--json',
  '--mermaid',
  '--env',
  '--explain',
  '--compact',
  '--show-secrets',
]);

export interface AxArgs {
  readonly positionals: readonly string[];
  readonly rawPositionals: readonly string[];
  readonly entry: string | undefined;
  readonly method: string | undefined;
  readonly path: string | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
  readonly base: string | undefined;
  readonly prefix: string | undefined;
  readonly maxRoutes: number | undefined;
  readonly include: readonly string[] | undefined;
  readonly category: string | undefined;
  readonly state: string | undefined;
  readonly maxBodyBytes: number | undefined;
  readonly maxEvents: number | undefined;
  readonly timeoutMs: number | undefined;
  readonly runtime: string | undefined;
  readonly route: string | undefined;
  readonly module: string | undefined;
  readonly errorCode: string | undefined;
  readonly maxTokens: number | undefined;
  readonly plain: boolean;
  readonly strict: boolean;
  readonly probeGet: boolean;
  readonly mermaid: boolean;
  readonly explain: boolean;
  readonly compact: boolean;
  readonly showSecrets: boolean;
}

function isPositionalEntry(item: string): boolean {
  if (!ENTRY_PATTERN.test(item)) return false;
  if (/^https?:\/\//.test(item)) return false;
  if (item.startsWith('/')) return existsSync(item);
  return true;
}

function usage(message: string, fix: string): CliErrorEnvelope {
  return cliError('CLI_USAGE', message, { status: 400, fix });
}

function splitMethodPair(item: string): string[] {
  const [head, ...rest] = item.split(/\s+/);
  return head !== undefined && HTTP_METHODS.includes(head.toUpperCase()) && rest.length === 1
    ? [head.toUpperCase(), ...rest]
    : [item];
}

function parseHeader(raw: string): readonly [string, string] | undefined {
  const separator = raw.indexOf(':');
  if (separator <= 0) return undefined;
  return [raw.slice(0, separator).trim().toLowerCase(), raw.slice(separator + 1).trim()];
}

export function parseAxArgs(args: readonly string[]): AxArgs | CliErrorEnvelope {
  const queue = [...args];
  const rawPositionals: string[] = [];
  const values = new Map<string, string>();
  const headers: Record<string, string> = {};
  const flags = new Set<string>();

  let token = queue.shift();
  while (token !== undefined) {
    const normalized = SHORT_ALIASES[token] ?? token;
    if (VALUE_FLAGS.has(normalized)) {
      const value = queue.shift();
      if (value === undefined) return usage(`${normalized} requires a value`, `Pass ${normalized} followed by its value.`);
      if (normalized === '--header') {
        const header = parseHeader(value);
        if (header === undefined) return usage(`--header must look like "name: value"`, 'Example: --header "x-user: 1"');
        headers[header[0]] = header[1];
      } else {
        values.set(normalized, value);
      }
    } else if (BOOLEAN_FLAGS.has(normalized)) {
      flags.add(normalized);
    } else if (normalized.startsWith('--')) {
      return usage(`Unknown option ${normalized}`, 'Run the command with --help to see its options.');
    } else {
      rawPositionals.push(token);
    }
    token = queue.shift();
  }

  const tokens = rawPositionals.flatMap(splitMethodPair);
  const entryToken = values.has('--entry') ? undefined : tokens.find(isPositionalEntry);
  const entry = values.get('--entry') ?? entryToken;

  const rawMaxRoutes = values.get('--max-routes');
  let maxRoutes: number | undefined;
  if (rawMaxRoutes !== undefined) {
    const parsedMax = Number(rawMaxRoutes);
    if (!Number.isInteger(parsedMax) || parsedMax < 1) {
      return usage('--max-routes must be a positive integer', 'Example: --max-routes 25');
    }
    maxRoutes = parsedMax;
  }

  const rawInclude = values.get('--include');
  const include =
    rawInclude !== undefined
      ? rawInclude
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
      : undefined;

  let method = values.get('--method')?.toUpperCase();
  let path = values.get('--path');
  const positionals: string[] = [];
  for (const item of tokens) {
    if (item === entryToken) continue;
    const upper = item.toUpperCase();
    if (method === undefined && HTTP_METHODS.includes(upper)) {
      method = upper;
    } else if (path === undefined && PATH_PATTERN.test(item)) {
      path = item;
    } else {
      positionals.push(item);
    }
  }

  const parsePositiveInt = (flag: string): number | CliErrorEnvelope | undefined => {
    const raw = values.get(flag);
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) {
      return usage(`${flag} must be a positive integer`, `Example: ${flag} 100`);
    }
    return n;
  };
  const maxBodyBytes = parsePositiveInt('--max-body-bytes');
  if (typeof maxBodyBytes === 'object') return maxBodyBytes;
  const maxEvents = parsePositiveInt('--max-events');
  if (typeof maxEvents === 'object') return maxEvents;
  const timeoutMs = parsePositiveInt('--timeout');
  if (typeof timeoutMs === 'object') return timeoutMs;
  const maxTokens = parsePositiveInt('--max-tokens');
  if (typeof maxTokens === 'object') return maxTokens;

  return {
    positionals,
    rawPositionals,
    entry,
    method,
    path,
    headers,
    body: values.get('--body'),
    base: values.get('--base'),
    prefix: values.get('--prefix'),
    maxRoutes,
    include,
    category: values.get('--category'),
    state: values.get('--state'),
    maxBodyBytes,
    maxEvents,
    timeoutMs,
    runtime: values.get('--runtime'),
    route: values.get('--route'),
    module: values.get('--module'),
    errorCode: values.get('--error-code'),
    maxTokens,
    plain: flags.has('--plain'),
    strict: flags.has('--strict'),
    probeGet: flags.has('--probe-get'),
    mermaid: flags.has('--mermaid'),
    explain: flags.has('--explain'),
    compact: flags.has('--compact'),
    showSecrets: flags.has('--show-secrets'),
  };
}
