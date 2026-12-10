import { describe, expect, it } from 'vitest';

import { ERROR_CATALOG } from '../../packages/errors/src/catalog.js';
import { errorPage, withFilesEntries } from '../generate-ax-artifacts.js';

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
    expect(page.startsWith('---\ntitle: "NOT_FOUND"\n')).toBe(true);
    expect(page).toContain(`**Status:** 404 ${entry.title}`);
    expect(page).toContain(entry.fix);
    expect(page).toContain("getErrorCatalogEntry('NOT_FOUND')");
    expect(page).toContain('"code": "NOT_FOUND"');
    expect(page).toContain(`"docs": "https://nextrush.dev/docs/errors/NOT_FOUND"`);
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
