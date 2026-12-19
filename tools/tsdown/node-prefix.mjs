import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const NODE_BUILTINS = [
  'assert',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'domain',
  'events',
  'fs',
  'http',
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'os',
  'path',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'repl',
  'stream',
  'string_decoder',
  'timers',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
];

const SPECIFIER = new RegExp(`(from\\s*|require\\(\\s*|import\\(\\s*)(['"])((?:${NODE_BUILTINS.join('|')})(?:/[^'"]+)?)\\2`, 'g');

/**
 * Re-add the `node:` prefix to every bare builtin specifier in a package `dist/index.js`.
 *
 * Deno decides whether to route a module through its Node compatibility layer from the
 * specifier alone, so a bare `'fs/promises'` left behind by any bundler or transform
 * silently opts the consumer out of that layer.
 */
export async function addNodePrefix(packageDir) {
  const distPath = join(packageDir, 'dist', 'index.js');
  const content = await readFile(distPath, 'utf-8');
  const rewritten = content.replace(SPECIFIER, (match, lead, quote, specifier) =>
    specifier.startsWith('node:') ? match : `${lead}${quote}node:${specifier}${quote}`
  );
  if (rewritten === content) return;
  await writeFile(distPath, rewritten);
  console.log('[tsdown] Added node: prefix for Deno compatibility');
}
