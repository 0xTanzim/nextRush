import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TokenFinding {
  file: string;
  line: number;
  rule: 'no-literal-hex' | 'no-handset-fd' | 'no-blue-rush' | 'learning-as-text';
  message: string;
}

const BLUE_RUSH_HEXES = new Set([
  '#3b82f6',
  '#2563eb',
  '#60a5fa',
  '#1d4ed8',
  '#1e40af',
  '#1e3a8a',
  '#172554',
  '#eff6ff',
  '#dbeafe',
  '#bfdbfe',
  '#93c5fd',
]);

const LITERAL_HEX_ALLOWLIST: Record<string, Set<string>> = {
  'src/components/logo.tsx': new Set(['#f16913', '#fee6ce']),
  'src/components/icons/package-manager-icons.tsx': new Set(['#f9ad00', '#fbf0df', '#febbd0', '#fff', '#c00', '#2c8ebb']),

  'src/components/mdx/doc-page.tsx': new Set(['#e69f00', '#56b4e9', '#009e73', '#d55e00', '#cc79a7', '#0072b2']),
  'src/components/mdx/benchmark-dashboard.tsx': new Set(['#e69f00', '#56b4e9', '#009e73', '#d55e00', '#cc79a7', '#0072b2']),

  'src/components/packages/badges.tsx': new Set(['#057088', '#166534']),

  '(core-routing)/router.mdx': new Set(['#fff', '#22c55e', '#16a34a', '#f59e0b', '#d97706', '#666']),
  'reference/index.mdx': new Set(['#fff', '#22c55e', '#16a34a', '#f59e0b', '#d97706', '#ec4899', '#db2777', '#666']),
  '(core-framework)/routing.mdx': new Set(['#fff', '#f59e0b', '#d97706']),
  'mounting-and-grouping-routes.mdx': new Set(['#fff', '#f59e0b', '#d97706']),
  'content/docs/index.mdx': new Set(['#fff', '#64748b', '#f59e0b', '#d97706', '#22c55e', '#16a34a', '#475569', '#666']),
  'content/docs/recipes/email/index.mdx': new Set(['#fff', '#475569', '#666']),
};

const NON_COLOR_HEX = new Set(['#8659']);

const BRAND_ORANGE_HEXES = new Set([
  '#f16913',
  '#db5e10',
  '#c5530e',
  '#ff8a34',
  '#ffa25c',
  '#bc4e08',
  '#8f3d08',
  '#057088',
  '#166534',
]);

function isAllowlistedHex(file: string, hex: string): boolean {
  const lower = hex.toLowerCase();
  for (const [suffix, allowed] of Object.entries(LITERAL_HEX_ALLOWLIST)) {
    if (file.endsWith(suffix)) {
      for (const a of allowed) if (a.toLowerCase() === lower) return true;
    }
  }
  return false;
}

function isSurfaceHex(raw: string, index: number): boolean {
  const start = Math.max(0, index - 120);
  const end = Math.min(raw.length, index + 120);
  const ctx = raw.slice(start, end);

  if (/className|style=|\bstyle\b|background|border|color:\s*#/.test(ctx)) return true;

  if (/(color|fill|stroke):\s*'#/.test(ctx)) return false;
  if (/fill=|stroke=/.test(ctx)) return false;
  // Bare data-field hex (`color: '#E69F00'` in a palette object) — the
  // `color:` above catches it; otherwise default to flagging conservatively.
  return true;
}

/** Recursively collect every source file (tsx/ts/mdx/css) under a dir. */
function collectSources(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectSources(full));
    } else if (/\.(tsx|ts|mdx|css)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** Find a regex match's 1-based line number within `raw`. */
function lineAt(raw: string, index: number): number {
  return raw.slice(0, index).split('\n').length;
}

function checkComponentUsage(srcRoot: string, contentRoot: string): TokenFinding[] {
  const findings: TokenFinding[] = [];
  const targetDirs = [srcRoot, contentRoot];
  const scanned: string[] = [];

  for (const dir of targetDirs) {
    for (const abs of collectSources(dir)) {
      if (abs.endsWith('global.css')) continue;
      scanned.push(abs);
      const raw = readFileSync(abs, 'utf-8');
      const rel = relative(process.cwd(), abs);

      const hexRe = /#[0-9a-fA-F]{3,8}\b/g;
      let m: RegExpExecArray | null;
      while ((m = hexRe.exec(raw)) !== null) {
        if (isAllowlistedHex(rel, m[0])) continue;
        if (NON_COLOR_HEX.has(m[0].toLowerCase())) continue;
        if (BRAND_ORANGE_HEXES.has(m[0].toLowerCase())) continue;
        if (!isSurfaceHex(raw, m.index)) continue;
        findings.push({
          file: rel,
          line: lineAt(raw, m.index),
          rule: 'no-literal-hex',
          message: `Raw hex "${m[0]}" in component/content — use a Semantic token (var(--surface-*), var(--text-*), var(--brand-*), var(--status-*)).`,
        });
      }

      const rushRe = /--rush-[a-z-]+/g;
      while ((m = rushRe.exec(raw)) !== null) {
        findings.push({
          file: rel,
          line: lineAt(raw, m.index),
          rule: 'no-blue-rush',
          message: `Retired "--${m[0].slice(2)}" token — use the orange Semantic token instead.`,
        });
      }

      for (const hex of BLUE_RUSH_HEXES) {
        let idx = raw.toLowerCase().indexOf(hex.toLowerCase());
        while (idx !== -1) {
          if (!isAllowlistedHex(rel, hex)) {
            findings.push({
              file: rel,
              line: lineAt(raw, idx),
              rule: 'no-blue-rush',
              message: `Electric Rush blue "${hex}" — use the orange identity tokens (diagram fills → #F16913 / #C5530E).`,
            });
          }
          idx = raw.toLowerCase().indexOf(hex.toLowerCase(), idx + 1);
        }
      }

      const FAILING_LEARNING_AS_TEXT = new Set(['application', 'router', 'context', 'runtime', 'extension']);

      const learningTextRe = /(?<!dark:)text-\[var\(--learning-([a-z-]+)\)\]/g;
      while ((m = learningTextRe.exec(raw)) !== null) {
        const hue = m[1];
        if (!FAILING_LEARNING_AS_TEXT.has(hue)) continue;
        const lineStart = raw.lastIndexOf('\n', m.index - 1) + 1;
        const lineEnd = raw.indexOf('\n', m.index);
        const line = raw.slice(lineStart, lineEnd === -1 ? raw.length : lineEnd);

        if (/<(Sparkles|Package|Rocket|Folder|FolderOpen|FileCode|Star|Shield|Globe|Puzzle|Lock|Zap|AlertTriangle|Check|X|ChevronRight|ArrowRight|Icon)\b/.test(line)) continue;
        findings.push({
          file: rel,
          line: lineAt(raw, m.index),
          rule: 'learning-as-text',
          message: `Learning token "--learning-${hue}" used as text — light hue fails 4.5:1 as small text (${hue === 'application' ? '3.10' : hue === 'router' ? '3.56' : hue === 'context' ? '3.68' : hue === 'runtime' ? '3.77' : '2.94'}:1); use a dark shade (e.g. #057088) or --text-secondary.`,
        });
      }
    }
  }

  return findings;
}

function checkGlobalCss(cssPath: string): TokenFinding[] {
  const findings: TokenFinding[] = [];
  const raw = readFileSync(cssPath, 'utf-8');
  const rel = relative(process.cwd(), cssPath);

  const fdRe = /--color-fd-[\w-]+\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\(|color-mix\([^)]*#[0-9a-fA-F])/g;
  let m: RegExpExecArray | null;
  while ((m = fdRe.exec(raw)) !== null) {
    findings.push({
      file: rel,
      line: lineAt(raw, m.index),
      rule: 'no-handset-fd',
      message: `Hand-set --color-fd-* value — derive from a Semantic token instead (TOKENS.md §6).`,
    });
  }

  const rushRe = /--rush-[a-z-]+\s*:/g;
  while ((m = rushRe.exec(raw)) !== null) {
    findings.push({
      file: rel,
      line: lineAt(raw, m.index),
      rule: 'no-blue-rush',
      message: `Retired "--${m[0].slice(2)}" definition remains in global.css — remove or re-point to the orange ramp.`,
    });
  }

  return findings;
}

export function checkTokens(
  srcRoot: string,
  contentRoot: string,
  cssPath: string
): TokenFinding[] {
  return [...checkComponentUsage(srcRoot, contentRoot), ...checkGlobalCss(cssPath)];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const appRoot = join(__dirname, '../..');
  const srcRoot = join(appRoot, 'src');
  const contentRoot = join(appRoot, 'content/docs');
  const cssPath = join(appRoot, 'src/app/global.css');

  const findings = checkTokens(srcRoot, contentRoot, cssPath);
  for (const f of findings) {
    console.log(`${f.file}:${f.line} — [${f.rule}] ${f.message}`);
  }
  console.log(`\n${findings.length} token finding(s).`);
  process.exit(findings.length > 0 ? 1 : 0);
}
