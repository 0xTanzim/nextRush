import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractCodeBlocks, readMdxDocs, type MdxDoc } from './lib/fs-walk.js';
import { resolveNextrushClassSubpathEntry, resolveWorkspacePackages } from './lib/package-resolver.js';

export interface CompileFinding {
  file: string;
  startLine: number;
  message: string;
}

const TS_LANGS = ['ts', 'typescript'] as const;

const TSC_DIAGNOSTIC_RE = /^(.*)\((\d+),\d+\): error TS(\d+): (.*)$/;

interface RawDiagnostic {
  fileName: string;
  line: number;
  code: number;
  message: string;
}

function buildTempTsconfig(paths: Record<string, string[]>, websiteRoot: string, snippetFiles: string[]): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2025',
        module: 'ESNext',
        moduleResolution: 'bundler',
        lib: ['ES2025', 'DOM'],
        types: ['node'],
        typeRoots: [join(websiteRoot, 'node_modules/@types')],
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
        noEmit: true,
        experimentalDecorators: true,
        resolveJsonModule: true,
        paths,
      },
      files: snippetFiles,
    },
    null,
    2
  );
}

function resolveTscPath(): string {
  const require = createRequire(fileURLToPath(import.meta.url));
  const pkgJson = require.resolve('typescript/package.json');
  const tsc = join(dirname(pkgJson), 'lib/tsc.js');
  if (!existsSync(tsc)) {
    throw new Error(`Cannot locate tsc CLI for the workspace TypeScript (looked at ${tsc})`);
  }
  return tsc;
}

function runTsc(projectDir: string): RawDiagnostic[] {
  const tsc = resolveTscPath();
  let output = '';
  let stderr = '';
  try {
    output = execFileSync(process.execPath, [tsc, '-p', projectDir, '--pretty', 'false'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 180_000,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (err) {
    const e = err as { stdout?: unknown; stderr?: unknown; status?: unknown; signal?: unknown };

    if (e.signal !== undefined && e.signal !== null) {
      throw new Error(`tsc killed by signal ${String(e.signal)}: ${String(e.stderr ?? '').slice(0, 2000)}`);
    }
    if (e.status !== undefined && e.status !== 0 && e.status !== 1 && e.status !== 2) {
      throw new Error(`tsc exited with status ${String(e.status)}: ${String(e.stderr ?? e.stdout ?? '').slice(0, 2000)}`);
    }
    if (typeof e.stdout === 'string') output = e.stdout;
    else if (Buffer.isBuffer(e.stdout)) output = e.stdout.toString('utf-8');
    if (typeof e.stderr === 'string') stderr = e.stderr;
    else if (Buffer.isBuffer(e.stderr)) stderr = e.stderr.toString('utf-8');
  }
  const diagnostics: RawDiagnostic[] = [];
  for (const line of output.split('\n')) {
    const m = TSC_DIAGNOSTIC_RE.exec(line.trim());
    if (!m) continue;
    diagnostics.push({ fileName: m[1], line: Number(m[2]), code: Number(m[3]), message: m[4] });
  }
  if (diagnostics.length === 0 && stderr.trim() !== '') {
    throw new Error(`tsc produced no parseable diagnostics but wrote to stderr: ${stderr.slice(0, 2000)}`);
  }
  return diagnostics;
}

export interface CompileCheckOptions {
  contentRoot: string;
  packagesRoot: string;
  sampleSize?: number;
  docs?: MdxDoc[];
}

interface Snippet {
  tmpPath: string;
  code: string;
  sourceFile: string;
  startLine: number;
}

export function checkCompile(options: CompileCheckOptions): CompileFinding[] {
  const contentRoot = resolve(options.contentRoot);
  const packagesRoot = resolve(options.packagesRoot);
  const { sampleSize = 15 } = options;
  const docs = (options.docs ?? readMdxDocs(contentRoot))
    .slice()
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
    .slice(0, sampleSize);

  const websiteRoot = join(contentRoot, '..', '..');
  const projectDir = join(websiteRoot, `.verify-snippets-${process.pid}`);
  mkdirSync(projectDir, { recursive: true });

  try {
    const snippets: Snippet[] = [];
    let index = 0;
    for (const doc of docs) {
      for (const block of extractCodeBlocks(doc.raw, TS_LANGS)) {
        index += 1;
        const tmpPath = join(projectDir, `snippet__${index}.ts`);
        writeFileSync(tmpPath, block.code);
        snippets.push({ tmpPath, code: block.code, sourceFile: doc.relativePath, startLine: block.startLine });
      }
    }

    if (snippets.length === 0) return [];

    const paths: Record<string, string[]> = {};
    for (const pkg of resolveWorkspacePackages(packagesRoot)) {
      paths[pkg.name] = [pkg.entryFile];
    }
    const classSubpath = resolveNextrushClassSubpathEntry(packagesRoot);
    if (classSubpath) paths[classSubpath.name] = [classSubpath.entryFile];

    const byTmpPath = new Map(snippets.map((s) => [s.tmpPath, s] as const));
    const byResolvedPath = new Map(snippets.map((s) => [resolve(s.tmpPath), s] as const));
    const toSnippet = (fileName: string) => byTmpPath.get(fileName) ?? byResolvedPath.get(resolve(fileName));

    const toFinding = (snippet: Snippet, d: RawDiagnostic): CompileFinding => ({
      file: snippet.sourceFile,
      startLine: snippet.startLine + (d.line - 1),
      message: `TS${d.code}: ${d.message}`,
    });

    writeFileSync(
      join(projectDir, 'tsconfig.json'),
      buildTempTsconfig(
        paths,
        websiteRoot,
        snippets.map((s) => s.tmpPath)
      )
    );
    const pass1 = runTsc(projectDir);
    const syntaxBroken = new Set<string>();
    for (const d of pass1) {
      if (d.code >= 1000 && d.code < 2000) {
        const s = toSnippet(d.fileName);
        if (s) syntaxBroken.add(s.tmpPath);
      }
    }

    const findings: CompileFinding[] = [];
    if (syntaxBroken.size === 0) {
      for (const d of pass1) {
        const s = toSnippet(d.fileName);
        if (s) findings.push(toFinding(s, d));
      }
      return findings;
    }
    for (const d of pass1) {
      const s = toSnippet(d.fileName);
      if (s && syntaxBroken.has(s.tmpPath)) findings.push(toFinding(s, d));
    }

    const clean = snippets.filter((s) => !syntaxBroken.has(s.tmpPath));
    if (clean.length > 0) {
      writeFileSync(
        join(projectDir, 'tsconfig.json'),
        buildTempTsconfig(
          paths,
          websiteRoot,
          clean.map((s) => s.tmpPath)
        )
      );
      for (const d of runTsc(projectDir)) {
        const s = toSnippet(d.fileName);
        if (s) findings.push(toFinding(s, d));
      }
    }

    return findings;
  } finally {
    rmSync(projectDir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const contentRoot = join(__dirname, '../../content/docs');
  const packagesRoot = join(__dirname, '../../../../packages');

  const findings = checkCompile({ contentRoot, packagesRoot });
  for (const f of findings) {
    console.log(`${f.file}:${f.startLine} — ${f.message}`);
  }
  console.log(`\n${findings.length} code-example compile finding(s).`);
  process.exit(findings.length > 0 ? 1 : 0);
}
