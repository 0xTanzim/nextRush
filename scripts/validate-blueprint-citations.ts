import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface BlueprintCitationIssue {
  readonly file: string;
  readonly citation: string;
  readonly reason: 'missing-file' | 'missing-symbol';
}

const BLUEPRINT_DIRS = ['docs/adr', 'docs/RFC'] as const;
const FILE_EXTENSION = /\.(?:[cm]?[jt]sx?|md|json|ya?ml)$/i;
const ROOT_PATH = /^(?:\.playbook|\.github|apps|docs|examples|openspec|packages|scripts|tools)\//;

function walkMarkdown(root: string, dir: string, out: string[]): void {
  const absDir = path.join(root, dir);
  if (!existsSync(absDir)) return;
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(root, rel, out);
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(rel);
  }
}

function citationsFrom(source: string): string[] {
  const found: string[] = [];
  const links = /\[[^\]]*\]\(([^\s)]+)(?:\s+[^)]*)?\)/g;
  for (const match of source.matchAll(links)) {
    const value = match[1];
    if (!value || value.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(value)) continue;
    const candidate = value.split(/[?#]/, 1)[0] ?? '';
    if (candidate.includes('<') || candidate.includes('>')) continue;
    if (FILE_EXTENSION.test(candidate)) found.push(value);
  }
  const code = /`([^`]+)`/g;
  for (const match of source.matchAll(code)) {
    const value = match[1];
    const candidate = value?.split('#', 1)[0] ?? '';
    if (
      value &&
      !/[<>\{\}]/.test(candidate) &&
      ROOT_PATH.test(candidate) &&
      FILE_EXTENSION.test(candidate)
    ) {
      found.push(value);
    }
  }
  return found;
}

function resolveCitation(root: string, sourceFile: string, citation: string): string | undefined {
  const [rawFilePart, symbol] = citation.split('#', 2);
  const filePart = rawFilePart?.split('?', 1)[0];
  if (!filePart) return undefined;
  const normalized = filePart.replaceAll('\\', '/');
  const base = ROOT_PATH.test(normalized) ? root : path.dirname(path.join(root, sourceFile));
  const absPath = path.resolve(base, normalized);
  const rel = path.relative(root, absPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return undefined;
  return symbol ? `${absPath}\0${symbol}` : absPath;
}

export function validateBlueprintCitations(root = process.cwd()): BlueprintCitationIssue[] {
  const files: string[] = [];
  for (const dir of BLUEPRINT_DIRS) walkMarkdown(root, dir, files);
  const issues: BlueprintCitationIssue[] = [];
  for (const file of files) {
    const source = readFileSync(path.join(root, file), 'utf8');
    for (const citation of citationsFrom(source)) {
      const resolved = resolveCitation(root, file, citation);
      if (!resolved) continue;
      const separator = resolved.indexOf('\0');
      const target = separator === -1 ? resolved : resolved.slice(0, separator);
      if (!existsSync(target)) {
        issues.push({ file, citation, reason: 'missing-file' });
        continue;
      }
      if (separator !== -1 && /^[\w$]+$/.test(resolved.slice(separator + 1)) && /[A-Z_$]/.test(resolved.slice(separator + 1))) {
        const symbol = resolved.slice(separator + 1);
        const text = readFileSync(target, 'utf8');
        const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`).test(text)) {
          issues.push({ file, citation, reason: 'missing-symbol' });
        }
      }
    }
  }
  return issues;
}

function main(): void {
  const issues = validateBlueprintCitations(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  if (issues.length === 0) {
    process.stdout.write('Blueprint citations: no broken file or symbol citations found.\n');
    return;
  }
  for (const issue of issues) {
    process.stderr.write(`${issue.file}: ${issue.reason}: ${issue.citation}\n`);
  }
  process.exitCode = 1;
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main();
}
