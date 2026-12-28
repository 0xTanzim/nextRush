import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractCodeBlocks, readMdxDocs, type MdxDoc } from './lib/fs-walk.js';

export type LintRule =
  | 'forbidden-words'
  | 'heading-intent'
  | 'import-style'
  | 'legacy-component'
  | 'missing-doc-hero'
  | 'prose-dashes'
  | 'api-correctness'
  | 'raw-hex-mermaid';

export type LintSeverity = 'error' | 'warn';

export interface LintFinding {
  file: string;
  line: number;
  rule: LintRule;
  severity?: LintSeverity;
  message: string;
}

const BASE_FORBIDDEN_WORDS = [
  'simply',
  'just',
  'easy',
  'obviously',
  'straightforward',
  'powerful',
  'flexible',
  'robust',
  'enterprise-ready',
] as const;

const AI_SLOP_WORDS = [
  'delve',
  'enhance',
  'foster',
  'pivotal',
  'showcase',
  'testament',
  'underscore',
  'vibrant',
  'seamless',
  'leverage',
  'utilize',
  'crucial',
  'additionally',
] as const;

export const FORBIDDEN_WORDS = [...BASE_FORBIDDEN_WORDS, ...AI_SLOP_WORDS] as const;

function maskCode(raw: string): string {
  const preserveNewlines = (segment: string) => segment.replace(/[^\n]/g, ' ');
  return raw.replace(/```[\s\S]*?```/g, preserveNewlines).replace(/`[^`]*`/g, preserveNewlines);
}

function lineOf(raw: string, index: number): number {
  return raw.slice(0, index).split('\n').length;
}

function buildWordsRegex(words: readonly string[]): RegExp {
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`\\b(${escaped.join('|')})\\b`, 'gi');
}

function checkForbiddenWords(
  doc: MdxDoc,
  words: readonly string[],
  severity: LintSeverity
): LintFinding[] {
  const findings: LintFinding[] = [];
  const prose = maskCode(doc.raw);
  const re = buildWordsRegex(words);
  let match: RegExpExecArray | null;
  const seen = new Set<string>();
  while ((match = re.exec(prose)) !== null) {
    const word = match[1].toLowerCase();
    const line = lineOf(doc.raw, match.index);
    const key = `${word}:${line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      file: doc.relativePath,
      line,
      rule: 'forbidden-words',
      severity,
      message: `Forbidden word "${match[1]}"`,
    });
  }
  return findings;
}

const GENERIC_HEADINGS = new Set(
  [
    'details',
    'overview',
    'more information',
    'more info',
    'information',
    'misc',
    'miscellaneous',
    'notes',
    'other',
    'general',
  ].map((h) => h.toLowerCase())
);

function checkHeadingIntent(doc: MdxDoc): LintFinding[] {
  const findings: LintFinding[] = [];
  const re = /^(#{2,3})\s+(.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(doc.raw)) !== null) {
    const heading = match[2].trim().toLowerCase();
    if (GENERIC_HEADINGS.has(heading)) {
      findings.push({
        file: doc.relativePath,
        line: lineOf(doc.raw, match.index),
        rule: 'heading-intent',
        severity: 'error',
        message: `Generic heading "${match[2].trim()}" — describe intent, not structure`,
      });
    }
  }
  return findings;
}

const DEPRECATED_IMPORT_RE = /from\s+['"](@nextrush\/(?:decorators|controllers))['"]/g;

function checkImportStyle(doc: MdxDoc): LintFinding[] {
  const findings: LintFinding[] = [];
  const blocks = extractCodeBlocks(doc.raw, ['ts', 'typescript', 'js', 'javascript']);
  for (const block of blocks) {
    const re = new RegExp(DEPRECATED_IMPORT_RE);
    let match: RegExpExecArray | null;
    while ((match = re.exec(block.code)) !== null) {
      const lineWithinBlock = block.code.slice(0, match.index).split('\n').length - 1;
      findings.push({
        file: doc.relativePath,
        line: block.startLine + lineWithinBlock,
        rule: 'import-style',
        severity: 'error',
        message: `Imports from deprecated "${match[1]}" — use "nextrush/class" instead`,
      });
    }
  }
  return findings;
}

const LEGACY_COMPONENTS = [
  'Callout',
  'PackageInstall',
  'TypeTable',
  'Mermaid',
  'GuideAccordion',
  'RuntimeSupport',
  'SupportNote',
  'Takeaways',
  'MentalModelFlow',
  'WizardFlow',
  'SetupTimeline',
  'ScaffoldCommand',
  'DocStatStrip',
  'ModulesExplorer',
  'ClsTimelineExplorer',
  'ExtensionExplorer',
] as const;

const LEGACY_COMPONENT_RE = new RegExp(`<(${LEGACY_COMPONENTS.join('|')})(?=[\\s/>])`, 'g');

function checkLegacyComponents(doc: MdxDoc): LintFinding[] {
  const findings: LintFinding[] = [];
  const prose = maskCode(doc.raw);
  const re = new RegExp(LEGACY_COMPONENT_RE);
  let match: RegExpExecArray | null;
  while ((match = re.exec(prose)) !== null) {
    findings.push({
      file: doc.relativePath,
      line: lineOf(doc.raw, match.index),
      rule: 'legacy-component',
      severity: 'error',
      message: `Legacy component "<${match[1]}"`,
    });
  }
  return findings;
}

const DOC_HERO_RE = /<DocHero(?=[\s/>])/;

function checkMissingDocHero(doc: MdxDoc): LintFinding[] {
  const prose = maskCode(doc.raw);
  if (DOC_HERO_RE.test(prose)) return [];
  return [
    {
      file: doc.relativePath,
      line: 1,
      rule: 'missing-doc-hero',
      severity: 'error',
      message: 'Missing <DocHero component',
    },
  ];
}

const PROSE_DASH_RE = /[—–]/g;

function checkProseDashes(doc: MdxDoc): LintFinding[] {
  const findings: LintFinding[] = [];
  const prose = maskCode(doc.raw);
  const re = new RegExp(PROSE_DASH_RE);
  const seenLines = new Set<number>();
  let match: RegExpExecArray | null;
  while ((match = re.exec(prose)) !== null) {
    const line = lineOf(doc.raw, match.index);
    if (seenLines.has(line)) continue;
    seenLines.add(line);
    const label = match[0] === '—' ? 'em dash' : 'en dash';
    findings.push({
      file: doc.relativePath,
      line,
      rule: 'prose-dashes',
      severity: 'error',
      message: `Prose contains ${label} ("${match[0]}") — use comma, colon, or period`,
    });
  }
  return findings;
}

const API_CORRECTNESS_PATTERNS: ReadonlyArray<{ re: RegExp; message: string }> = [
  {
    re: /\breturn\s+ctx\.json\s*\(/g,
    message: 'Avoid "return ctx.json(...)" — ctx.json() mutates the context and returns void',
  },
  {
    re: /@(UseGuards|UseInterceptors|UseFilters)\b/g,
    message: 'Use singular decorator (@UseGuard/@UseInterceptor/@UseFilter) instead of plural decorator name',
  },
  {
    re: /\bonDispose\s*\(/g,
    message: 'Check lifecycle hook name — "onDispose(" is deprecated or incorrect',
  },
  {
    re: /\bstream\.send\s*\(/g,
    message: 'Check streaming API — "stream.send(" is deprecated or incorrect',
  },
];

function checkApiCorrectness(doc: MdxDoc): LintFinding[] {
  const findings: LintFinding[] = [];
  const blocks = extractCodeBlocks(doc.raw, ['ts', 'typescript', 'js', 'javascript']);
  for (const block of blocks) {
    for (const pattern of API_CORRECTNESS_PATTERNS) {
      const re = new RegExp(pattern.re);
      let match: RegExpExecArray | null;
      while ((match = re.exec(block.code)) !== null) {
        const lineWithinBlock = block.code.slice(0, match.index).split('\n').length - 1;
        findings.push({
          file: doc.relativePath,
          line: block.startLine + lineWithinBlock,
          rule: 'api-correctness',
          severity: 'error',
          message: pattern.message,
        });
      }
    }
  }
  return findings;
}

const DIAGRAM_OPEN_RE = /<(DiagramFrame|Mermaid)(?=[\s/>])/g;
const RAW_HEX_RE = /(?<!&)#[0-9a-fA-F]{3,8}\b/g;

function findJsxElementEnd(raw: string, start: number, tagName: string): number {
  let i = start;
  let braceDepth = 0;
  let quote: '"' | "'" | '`' | null = null;
  let selfClosing = false;
  let openEnd = -1;

  while (i < raw.length) {
    const ch = raw[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      if (braceDepth > 0) braceDepth--;
      i++;
      continue;
    }
    if (braceDepth === 0) {
      if (ch === '/' && raw[i + 1] === '>') {
        selfClosing = true;
        return i + 2;
      }
      if (ch === '>') {
        openEnd = i + 1;
        break;
      }
    }
    i++;
  }

  if (selfClosing || openEnd === -1) return raw.length;
  const closeIdx = raw.indexOf(`</${tagName}>`, openEnd);
  return closeIdx === -1 ? openEnd : closeIdx + tagName.length + 3;
}

function checkRawHexMermaid(doc: MdxDoc): LintFinding[] {
  const findings: LintFinding[] = [];
  const prose = maskCode(doc.raw);
  const openRe = new RegExp(DIAGRAM_OPEN_RE);
  let openMatch: RegExpExecArray | null;
  while ((openMatch = openRe.exec(prose)) !== null) {
    const tagName = openMatch[1];
    const start = openMatch.index;
    const end = findJsxElementEnd(doc.raw, start + openMatch[0].length, tagName);
    const snippet = doc.raw.slice(start, end);
    const hexRe = new RegExp(RAW_HEX_RE);
    let hexMatch: RegExpExecArray | null;
    while ((hexMatch = hexRe.exec(snippet)) !== null) {
      findings.push({
        file: doc.relativePath,
        line: lineOf(doc.raw, start + hexMatch.index),
        rule: 'raw-hex-mermaid',
        severity: 'error',
        message: `Raw hex color "${hexMatch[0]}" inside <${tagName}> — use design tokens instead`,
      });
    }
    openRe.lastIndex = Math.max(openRe.lastIndex, end);
  }
  return findings;
}

export function checkLintWarnings(
  contentRoot: string,
  docs: MdxDoc[] = readMdxDocs(contentRoot)
): LintFinding[] {
  const findings: LintFinding[] = [];
  for (const doc of docs) {
    findings.push(...checkForbiddenWords(doc, AI_SLOP_WORDS, 'warn'));
  }
  return findings;
}

export function checkLint(
  contentRoot: string,
  docs: MdxDoc[] = readMdxDocs(contentRoot)
): LintFinding[] {
  const findings: LintFinding[] = [];
  for (const doc of docs) {
    findings.push(...checkForbiddenWords(doc, BASE_FORBIDDEN_WORDS, 'error'));
    findings.push(...checkHeadingIntent(doc));
    findings.push(...checkImportStyle(doc));
    findings.push(...checkLegacyComponents(doc));
    findings.push(...checkMissingDocHero(doc));
    findings.push(...checkProseDashes(doc));
    findings.push(...checkApiCorrectness(doc));
    findings.push(...checkRawHexMermaid(doc));
  }
  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const contentRoot = join(__dirname, '../../content/docs');
  const docs = readMdxDocs(contentRoot);

  const errors = checkLint(contentRoot, docs);
  const warnings = checkLintWarnings(contentRoot, docs);
  const all = [...errors, ...warnings];

  for (const f of all) {
    const sev = f.severity ?? 'error';
    console.log(`${f.file}:${f.line} — [${sev}:${f.rule}] ${f.message}`);
  }

  const counts = new Map<string, number>();
  for (const f of all) {
    const key = `${f.severity ?? 'error'}:${f.rule}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  console.log('\nSummary by rule:');
  for (const [key, count] of [...counts.entries()].sort()) {
    console.log(`  ${key}: ${count}`);
  }
  console.log(`\n${errors.length} error(s), ${warnings.length} warning(s) (${all.length} total).`);
  process.exit(0);
}
