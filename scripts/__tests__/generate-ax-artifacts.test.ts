import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { ERROR_CATALOG } from '../../packages/errors/src/catalog.js';
import {
  buildAgentSpec,
  buildErrorsCatalog,
  errorPage,
  parseAxArgs,
  withFilesEntries,
  type AgentSpecBase,
} from '../generate-ax-artifacts.js';

const MULTILINE_PKG = `{
  "name": "@nextrush/sample",
  "description": "Sample \\u2014 keeps unicode escapes",
  "files": [
    "dist",
    "README.md"
  ],
  "sideEffects": ["./dist/index.js"]
}
`;

describe('withFilesEntries', () => {
  it('appends a multi-line files entry with the existing indentation and keeps every other byte', () => {
    const updated = withFilesEntries(MULTILINE_PKG, ['agent-manifest.json']);
    expect(updated).toBe(
      MULTILINE_PKG.replace('"README.md"\n  ]', '"README.md",\n    "agent-manifest.json"\n  ]'),
    );
    expect(updated).toContain('\\u2014');
  });

  it('appends into a single-line files array without reformatting it', () => {
    const raw = '{\n  "files": ["dist", "bin"],\n  "name": "x"\n}\n';
    expect(withFilesEntries(raw, ['errors.json'])).toBe('{\n  "files": ["dist", "bin", "errors.json"],\n  "name": "x"\n}\n');
  });

  it('fills an empty single-line files array without a leading separator', () => {
    const raw = '{\n  "files": [],\n  "name": "x"\n}\n';
    expect(withFilesEntries(raw, ['llms.txt'])).toBe('{\n  "files": ["llms.txt"],\n  "name": "x"\n}\n');
  });

  it('adds several entries in order and is idempotent when re-applied', () => {
    const once = withFilesEntries(MULTILINE_PKG, ['agent-manifest.json', 'errors.json', 'AGENTS.md']);
    const parsed = JSON.parse(once) as { files: string[] };
    expect(parsed.files).toEqual(['dist', 'README.md', 'agent-manifest.json', 'errors.json', 'AGENTS.md']);
    expect(withFilesEntries(once, ['agent-manifest.json', 'errors.json', 'AGENTS.md'])).toBe(once);
  });

  it('leaves a package.json without a files array untouched, since npm already publishes every file', () => {
    const raw = '{\n  "name": "x"\n}\n';
    expect(withFilesEntries(raw, ['agent-manifest.json'])).toBe(raw);
  });
});

describe('errorPage', () => {
  const entry = ERROR_CATALOG['NOT_FOUND'];

  it('renders the catalog fix, status, and code into an MDX page with frontmatter', () => {
    if (entry === undefined) throw new Error('NOT_FOUND missing from catalog');
    const page = errorPage(entry);
    expect(page.startsWith('---\ntitle: "NOT_FOUND"\ntype: reference\n')).toBe(true);
    expect(page).toContain('lifecycle: stable');
    expect(page).toContain('keywords: ["NOT_FOUND", "404", "Not Found"]');
    expect(page).toContain(`404 · ${entry.title}`);
    expect(page).toContain(entry.fix);
    expect(page).toContain("getErrorCatalogEntry('NOT_FOUND')");
    expect(page).toContain('"code": "NOT_FOUND"');
    expect(page).toContain(`"docs": "https://nextrush.dev/docs/errors/NOT_FOUND"`);
  });

  it('emits v7-safe error pages without legacy Callout tags or prose dashes', () => {
    if (entry === undefined) throw new Error('NOT_FOUND missing from catalog');
    const page = errorPage(entry);
    expect(page).not.toContain('<Callout');
    expect(page).not.toMatch(/[—–]/);
    expect(page).toContain('<CheckListCard');
  });

  it('rejects MDX-sensitive characters in catalog text instead of emitting broken pages', () => {
    const hostile = { ...entry!, fix: 'Use <Component> or {value}' };
    expect(() => errorPage(hostile)).toThrow(/MDX-sensitive characters/);
  });

  it('escapes quotes in the frontmatter description so the YAML stays valid', () => {
    const quoted = { ...entry!, fix: 'Send a "fresh" token' };
    const page = errorPage(quoted);
    expect(page).toContain('description: "HTTP 404 Not Found. Send a \\"fresh\\" token"');
  });
});

const BASE: AgentSpecBase = {
  description: 'Sample framework',
  homepage: 'https://nextrush.dev',
  repository: 'https://github.com/0xTanzim/nextRush',
  docsPaths: { base: '/docs', llm_txt: '/llm.txt', llms_txt: '/llms.txt', llms_full: '/llms-full.txt', skills: '/skills.json' },
  publicApi: { '@nextrush/core': ['createApp'] },
  constraints: ['Zero external runtime dependencies'],
  paradigms: ['functional'],
  context_api: { input: ['ctx.body'], output: ['ctx.json()'], middleware: ['ctx.next()'] },
};

const PACKAGES = [
  { name: '@nextrush/router', version: '4.4.0', description: 'Router', source: 'packages/router', entrypoints: ['.'] },
  { name: '@nextrush/core', version: '4.4.0', description: 'Core', source: 'packages/core', entrypoints: ['.', './ax'] },
];

describe('buildAgentSpec', () => {
  const spec = buildAgentSpec({ base: BASE, packages: PACKAGES, nextrushVersion: '4.4.0', errorCount: 41 });

  it('derives docs URLs from the homepage and the base paths', () => {
    expect(spec.docs).toEqual({
      base_url: 'https://nextrush.dev/docs',
      llm_txt: 'https://nextrush.dev/llm.txt',
      llms_txt: 'https://nextrush.dev/llms.txt',
      llms_full: 'https://nextrush.dev/llms-full.txt',
      skills: 'https://nextrush.dev/skills.json',
    });
  });

  it('lists packages sorted by name with a source URL and only the curated public_api', () => {
    expect(spec.packages).toEqual([
      {
        name: '@nextrush/core',
        version: '4.4.0',
        responsibility: 'Core',
        entrypoints: ['.', './ax'],
        source_url: 'https://github.com/0xTanzim/nextRush/tree/main/packages/core',
        public_api: ['createApp'],
      },
      {
        name: '@nextrush/router',
        version: '4.4.0',
        responsibility: 'Router',
        entrypoints: ['.'],
        source_url: 'https://github.com/0xTanzim/nextRush/tree/main/packages/router',
      },
    ]);
  });

  it('reports the error catalog size and carries the hand-authored facts through unchanged', () => {
    expect(spec.errors).toEqual({
      schema: 'nextrush.error.v1',
      catalog: 'https://nextrush.dev/docs/errors',
      count: 41,
    });
    expect(spec.constraints).toEqual(BASE.constraints);
    expect(spec.context_api).toEqual(BASE.context_api);
    expect(spec.version).toBe('4.4.0');
  });

  it('fails when a curated public_api names a package that is not in the workspace', () => {
    expect(() =>
      buildAgentSpec({
        base: { ...BASE, publicApi: { '@nextrush/removed': ['Gone'] } },
        packages: PACKAGES,
        nextrushVersion: '4.4.0',
        errorCount: 41,
      }),
    ).toThrow(/@nextrush\/removed/);
  });
});

describe('buildErrorsCatalog', () => {
  it('emits schema, entries, and sorted machine-readable deprecation migrations', () => {
    const catalog = buildErrorsCatalog([
      {
        code: 'NOT_FOUND',
        status: 404,
        title: 'Not Found',
        fix: 'Check route',
        docs: 'https://nextrush.dev/docs/errors/NOT_FOUND',
      },
    ]);

    expect(catalog.schema).toBe('nextrush.error-catalog.v1');
    expect(catalog.count).toBe(1);
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.migrations.length).toBeGreaterThanOrEqual(7);
    expect(catalog.migrations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          package: '@nextrush/types',
          symbol: 'ServerAddress.hostname',
          replacement: 'ServerAddress.host',
        }),
        expect.objectContaining({
          package: '@nextrush/adapter-edge',
          symbol: 'createHandler',
          replacement: 'createFetchHandler',
        }),
      ]),
    );
  });
});

describe('parseAxArgs and CLI flag handling', () => {
  const scriptPath = path.resolve(import.meta.dirname, '../generate-ax-artifacts.ts');

  it('parses known flags and rejects unknown flags without running generation', () => {
    expect(parseAxArgs([])).toEqual({ kind: 'run', checkOnly: false });
    expect(parseAxArgs(['--check'])).toEqual({ kind: 'run', checkOnly: true });
    expect(parseAxArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseAxArgs(['-h'])).toEqual({ kind: 'help' });
    expect(parseAxArgs(['--check', '--help'])).toEqual({ kind: 'help' });

    const err = parseAxArgs(['--bogus-flag']);
    expect(err.kind).toBe('error');
    if (err.kind === 'error') {
      expect(err.message).toContain('--bogus-flag');
      expect(err.message).toContain('Usage:');
    }
  });

  it('exits 0 on --help without writing files', () => {
    const res = spawnSync('bun', [scriptPath, '--help'], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Usage:');
    expect(res.stdout).not.toContain('AX artifacts written');
  });

  it('exits non-zero on unknown flags without writing files', () => {
    const res = spawnSync('bun', [scriptPath, '--bogus-flag'], { encoding: 'utf8' });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Unknown argument: --bogus-flag');
    expect(res.stdout).not.toContain('AX artifacts written');
  });
});

describe('release version script keeps AX artifacts synchronized', () => {
  it('runs pnpm artifacts:ax after changeset version so release PRs cannot fail artifacts:ax:check', () => {
    const pkgPath = path.resolve(import.meta.dirname, '../../package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
    const versionScript = pkg.scripts?.['version'] ?? '';
    const changesetIdx = versionScript.indexOf('changeset version');
    const axIdx = versionScript.indexOf('pnpm artifacts:ax');

    expect(changesetIdx).toBeGreaterThanOrEqual(0);
    expect(axIdx).toBeGreaterThan(changesetIdx);
  });
});
