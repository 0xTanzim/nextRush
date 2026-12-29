import { execFileSync } from 'node:child_process';

const IS_CHANGESET = (file: string): boolean =>
  file.startsWith('.changeset/') && file.endsWith('.md') && file !== '.changeset/README.md';

export function isReleaseImpactingPackageChange(file: string): boolean {
  if (!file.startsWith('packages/')) return false;
  if (/(^|\/)__tests__(\/|$)/.test(file)) return false;
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) return false;
  if (file.endsWith('.md') || file.endsWith('.mdx')) return false;
  return true;
}

export interface ChangesetGuardResult {
  readonly ok: boolean;
  readonly impactingFiles: readonly string[];
  readonly hasChangeset: boolean;
}

export function evaluateChangesetGuard(changedFiles: readonly string[]): ChangesetGuardResult {
  const hasChangeset = changedFiles.some(IS_CHANGESET);
  const impactingFiles = changedFiles.filter(isReleaseImpactingPackageChange);
  return {
    ok: impactingFiles.length === 0 || hasChangeset,
    impactingFiles,
    hasChangeset,
  };
}

function parseArg(args: readonly string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function gitChangedFiles(baseRef: string, headRef: string): string[] {
  const stdout = execFileSync('git', ['diff', '--name-only', `${baseRef}...${headRef}`], {
    encoding: 'utf8',
  });
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const baseRef = parseArg(args, '--base') ?? process.env.NEXTRUSH_BASE_REF ?? 'origin/main';
  const headRef = parseArg(args, '--head') ?? 'HEAD';

  let changed: string[];
  try {
    changed = gitChangedFiles(baseRef, headRef);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`❌ Changeset guard could not diff ${baseRef}...${headRef}: ${message}`);
    process.exit(1);
  }

  const result = evaluateChangesetGuard(changed);
  if (!result.ok) {
    console.error('Release-impacting package changes were detected without a changeset file.');
    console.error('Add one with: pnpm changeset');
    console.error('Changed files requiring a changeset:');
    for (const file of result.impactingFiles) {
      console.error(` - ${file}`);
    }
    process.exit(1);
  }

  console.log('Changeset guard passed.');
}
