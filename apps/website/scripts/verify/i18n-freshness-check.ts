import { existsSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMdxDocs, type MdxDoc } from './lib/fs-walk.js';

export interface TranslationFreshnessFinding {
  file: string;
  locale: string;
  reason: string;
}

function defaultI18nSourcePath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '../../src/lib/i18n.ts');
}

export function getNonDefaultLocales(i18nSourcePath: string = defaultI18nSourcePath()): string[] {
  if (!existsSync(i18nSourcePath)) return [];

  const source = readFileSync(i18nSourcePath, 'utf-8');
  const languagesMatch = source.match(/languages:\s*\[([^\]]*)\]/);
  const defaultMatch = source.match(/defaultLanguage:\s*['"]([^'"]+)['"]/);
  if (!languagesMatch || !defaultMatch) return [];

  const allLanguages = languagesMatch[1]
    .split(',')
    .map((s) => s.trim().replace(/['"]/g, ''))
    .filter(Boolean);
  const defaultLanguage = defaultMatch[1];

  return allLanguages.filter((lang) => lang !== defaultLanguage);
}

function gitLastModified(filePath: string): number | null {
  try {
    const output = execFileSync('git', ['log', '-1', '--format=%ct', '--', filePath], {
      encoding: 'utf-8',
      cwd: dirname(filePath),
    }).trim();
    return output ? Number(output) : null;
  } catch {
    return null;
  }
}

export function checkTranslationFreshness(
  contentRoot: string,
  docs: MdxDoc[] = readMdxDocs(contentRoot),
  i18nSourcePath: string = defaultI18nSourcePath()
): TranslationFreshnessFinding[] {
  const locales = getNonDefaultLocales(i18nSourcePath);
  const findings: TranslationFreshnessFinding[] = [];

  if (locales.length === 0) return findings;

  for (const doc of docs) {
    const sourcePath = join(contentRoot, doc.relativePath);

    for (const locale of locales) {
      const localizedPath = sourcePath.replace(/\.mdx$/, `.${locale}.mdx`);
      if (!existsSync(localizedPath)) continue;

      const sourceModified = gitLastModified(sourcePath) ?? statSync(sourcePath).mtimeMs / 1000;
      const localizedModified = gitLastModified(localizedPath) ?? statSync(localizedPath).mtimeMs / 1000;

      if (sourceModified > localizedModified) {
        findings.push({
          file: doc.relativePath,
          locale,
          reason: `English source is newer than the ${locale} translation — re-check for drift.`,
        });
      }
    }
  }

  return findings;
}

// Allow running standalone: `tsx apps/website/scripts/verify/i18n-freshness-check.ts`
if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const contentRoot = join(__dirname, '../../content/docs');
  const findings = checkTranslationFreshness(contentRoot);
  for (const f of findings) {
    console.log(`${f.file} [${f.locale}] — ${f.reason}`);
  }
  console.log(`\n${findings.length} translation-freshness finding(s).`);
  process.exit(findings.length > 0 ? 1 : 0);
}
