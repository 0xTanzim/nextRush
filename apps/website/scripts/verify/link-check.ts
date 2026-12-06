import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMdxDocs, type MdxDoc } from './lib/fs-walk.js';

export interface LinkFinding {
  file: string;
  line: number;
  link: string;
  reason: string;
}

const LINK_RE = /\]\((\/docs(?:\/[^)\s#]+)?)(#[^)\s]*)?\)/g;
const GROUP_SEGMENT_RE = /^\(.+\)$/;

function lineOf(raw: string, index: number): number {
  return raw.slice(0, index).split('\n').length;
}

function fileToDocsPath(relativePath: string): string {
  const noExt = relativePath.replace(/\.mdx$/, '');
  const segments = noExt
    .split('/')
    .filter((seg) => seg.length > 0 && !GROUP_SEGMENT_RE.test(seg));
  if (segments[segments.length - 1] === 'index') segments.pop();
  return segments.length > 0 ? `/docs/${segments.join('/')}` : '/docs';
}

export function checkLinks(contentRoot: string, docs: MdxDoc[] = readMdxDocs(contentRoot)): LinkFinding[] {
  const findings: LinkFinding[] = [];

  const validPaths = new Set<string>(docs.map((doc) => fileToDocsPath(doc.relativePath)));

  for (const doc of docs) {
    let match: RegExpExecArray | null;
    const re = new RegExp(LINK_RE);
    while ((match = re.exec(doc.raw)) !== null) {
      const docsPath = match[1].replace(/\/$/, '') || '/docs';
      if (!validPaths.has(docsPath)) {
        findings.push({
          file: doc.relativePath,
          line: lineOf(doc.raw, match.index),
          link: docsPath + (match[2] ?? ''),
          reason: `No page resolves to "${docsPath}"`,
        });
      }
    }
  }

  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const contentRoot = join(__dirname, '../../content/docs');
  const findings = checkLinks(contentRoot);
  for (const f of findings) {
    console.log(`${f.file}:${f.line} — ${f.reason} (${f.link})`);
  }
  console.log(`\n${findings.length} broken internal link(s) found.`);
  process.exit(findings.length > 0 ? 1 : 0);
}
