import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TokenValueFinding {
  file: string;
  line: number;
  token: string;
  message: string;
}

const FOUNDATION: Record<string, string> = {
  '--brand-50': '#FFF2E6',
  '--brand-100': '#FFE0C2',
  '--brand-200': '#FFC48A',
  '--brand-300': '#FFA04D',
  '--brand-500': '#F16913',
  '--brand-600': '#DB5E10',
  '--brand-700': '#C5530E',
  '--ink-page': '#0A0C0F',
  '--ink-sidebar': '#0E1116',
  '--ink-card': '#151A21',
  '--ink-elevated': '#1B222C',
  '--ink-code': '#10141B',

  '--hue-learning-application-light': '#F16913',
  '--hue-learning-application-dark': '#FF8A34',
  '--hue-learning-middleware-light': '#7C3AED',
  '--hue-learning-middleware-dark': '#A78BFA',
  '--hue-learning-router-light': '#EA580C',
  '--hue-learning-router-dark': '#FB923C',
  '--hue-learning-context-light': '#0891B2',
  '--hue-learning-context-dark': '#22D3EE',
};

const LIGHT_SEMANTIC: Record<string, string> = {
  '--surface-page': '#FCFCFD',
  '--surface-sidebar': '#EFF1F5',
  '--surface-card': '#FFFFFF',
  '--surface-elevated': '#EEF0F4',
  '--surface-code': '#F3F5F8',
  '--ds-text-primary': '#14161A',
  '--ds-text-secondary': '#3D424A',
  '--ds-text-muted': '#5F6670',
  '--ds-text-subtle': '#8E959F',
  '--border-subtle': '#E7EAF0',
  '--border-default': '#D9DEE6',
  '--border-strong': '#C6CDD8',
  '--border-interactive': '#7A828C',
  '--brand-link': '#9A3412',
  '--brand-hover': '#8C3408',
  '--brand-solid': '#C6450A',
  '--brand-solid-hover': '#A83A08',
  '--brand-focus': '#C2410C',
};

const DARK_SEMANTIC: Record<string, string> = {
  '--surface-page': 'var(--ink-page)',
  '--surface-sidebar': 'var(--ink-sidebar)',
  '--surface-card': 'var(--ink-card)',
  '--surface-elevated': 'var(--ink-elevated)',
  '--surface-code': 'var(--ink-code)',
  '--ds-text-primary': '#F4F6F8',
  '--ds-text-secondary': '#C6CBD3',
  '--ds-text-muted': '#9AA2AE',
  '--ds-text-subtle': '#727A86',
  '--border-subtle': '#232B36',
  '--border-default': '#303948',
  '--border-strong': '#404D61',
  '--border-interactive': '#6B7482',
  '--brand-link': '#FF9440',
  '--brand-hover': '#FFAB66',
  '--brand-solid': '#C6450A',
  '--brand-solid-hover': '#A83A08',
  '--brand-focus': '#FF9440',
};

function norm(v: string): string {
  return v.replace(/;\s*$/, '').trim().replace(/#([0-9a-f]{6})/gi, '#$1').toLowerCase();
}

function extractBlock(raw: string, blockSelector: string): Map<string, { value: string; line: number }> {
  const out = new Map<string, { value: string; line: number }>();

  const re = new RegExp(`${blockSelector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([\\s\\S]*?)\\}`, 'g');
  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = re.exec(raw)) !== null) {
    const block = blockMatch[1];
    const tokenRe = /(--[\w-]+)\s*:\s*([^;]+);/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(block)) !== null) {
      const line = raw.slice(0, blockMatch.index + m.index).split('\n').length;
      out.set(m[1], { value: m[2], line });
    }
  }
  return out;
}

export function checkTokenValues(cssPath: string): TokenValueFinding[] {
  const findings: TokenValueFinding[] = [];
  const raw = readFileSync(cssPath, 'utf-8');
  const rel = join('apps/website/src/app', 'global.css');

  const root = extractBlock(raw, ':root');
  const light = extractBlock(raw, '.light');
  const dark = extractBlock(raw, '.dark');

  const check = (map: Map<string, { value: string; line: number }>, expected: Record<string, string>, scope: string) => {
    for (const [token, want] of Object.entries(expected)) {
      const got = map.get(token);
      if (!got) {
        findings.push({ file: rel, line: 0, token, message: `Missing ${scope} token ${token} (expected ${want}).` });
      } else if (norm(got.value) !== norm(want)) {
        findings.push({
          file: rel,
          line: got.line,
          token,
          message: `${scope} token ${token} is ${got.value} — expected ${want} (per TOKENS.md).`,
        });
      }
    }
  };

  check(root, FOUNDATION, 'Foundation');
  check(light, LIGHT_SEMANTIC, 'Light');
  check(dark, DARK_SEMANTIC, 'Dark');

  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const cssPath = join(__dirname, '../../src/app/global.css');
  const findings = checkTokenValues(cssPath);
  for (const f of findings) {
    console.log(`${f.file}${f.line ? ':' + f.line : ''} — [${f.token}] ${f.message}`);
  }
  console.log(`\n${findings.length} token-value finding(s).`);
  process.exit(findings.length > 0 ? 1 : 0);
}
