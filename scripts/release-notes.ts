export interface PublishedPackage {
  readonly name: string;
  readonly version: string;
}

export function parsePublishedPackages(json: string): PublishedPackage[] {
  if (!json || !json.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const packages: PublishedPackage[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { name, version } = entry as Record<string, unknown>;
    if (typeof name === 'string' && typeof version === 'string') {
      packages.push({ name, version });
    }
  }
  return packages;
}

export function deriveProductVersion(published: readonly PublishedPackage[]): string | null {
  const meta = published.find((pkg) => pkg.name === 'nextrush');
  return meta ? meta.version : null;
}

export const PACKAGE_RELEASE_RE =
  /^(nextrush|create-nextrush|@nextrush\/[a-z0-9-]+)@\d+\.\d+\.\d+$/;

export const CANONICAL_RELEASE_NAME_RE = /^NextRush v\d+\.\d+\.\d+( - .*)?$/;
export const CANONICAL_TAG_RE = /^v\d+\.\d+\.\d+$/;

export function isPackageReleaseName(name: string): boolean {
  return PACKAGE_RELEASE_RE.test(name);
}

export function isCanonicalReleaseName(name: string, tagName?: string): boolean {
  if (CANONICAL_RELEASE_NAME_RE.test(name)) return true;
  if (tagName && CANONICAL_TAG_RE.test(tagName)) return true;
  return false;
}

export function extractVersionFromPackageName(name: string): string | null {
  const match = PACKAGE_RELEASE_RE.exec(name);
  return match ? match[0].slice(match[0].lastIndexOf('@') + 1) : null;
}

export function packageNameFromReleaseName(name: string): string {
  return name.replace(/@\d+\.\d+\.\d+$/, '');
}

export function extractChangelogSection(changelog: string, version: string): string | null {
  const lines = changelog.split(/\r?\n/);
  const wanted = `## ${version}`;
  const start = lines.findIndex((line) => line.trim() === wanted);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i]?.startsWith('## ')) {
      end = i;
      break;
    }
  }
  const section = lines
    .slice(start + 1, end)
    .join('\n')
    .trim();
  return section.length > 0 ? section : null;
}

const ATTRIBUTION_PREFIX_RE =
  /^-\s*(?:\[[^\]]*\]\([^)]*\)\s*){1,2}Thanks\s+\[@[^\]]+\]\([^)]*\)!\s*-\s*/;

const DEPENDENCY_BULLET_RE = /^-\s+(?:@nextrush\/[a-z0-9-]+|nextrush|create-nextrush)@/;

export function extractMeaningfulBullets(markdown: string): string[] {
  const bullets: string[] = [];
  let pending = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') {
      pending = false;
      continue;
    }
    if (line.startsWith('- ')) {
      if (line.startsWith('- Updated dependencies') || DEPENDENCY_BULLET_RE.test(line)) {
        pending = false;
        continue;
      }
      const cleaned = line.replace(ATTRIBUTION_PREFIX_RE, '- ').replace(/^-\s*/, '- ').trimEnd();
      bullets.push(cleaned);
      pending = true;
    } else if (pending) {
      bullets[bullets.length - 1] = `${bullets[bullets.length - 1] ?? ''} ${line}`;
    }
  }
  return bullets;
}

export interface AssembleBodyOptions {
  readonly productVersion: string;
  readonly packages: readonly PublishedPackage[];
  readonly changes: ReadonlyMap<string, string>;
  readonly highlights?: readonly string[];
}

export function assembleReleaseBody(options: AssembleBodyOptions): string {
  const { productVersion, changes, highlights } = options;
  const packages = [...options.packages].sort((a, b) => {
    if (a.name === 'nextrush') return -1;
    if (b.name === 'nextrush') return 1;
    return a.name.localeCompare(b.name);
  });

  const out: string[] = [];
  out.push(`# NextRush v${productVersion}`);

  if (highlights && highlights.length > 0) {
    out.push('', '## Highlights', '');
    out.push(...highlights);
  }

  out.push('', '## Packages', '', '| Package | Version |', '| --- | --- |');
  for (const pkg of packages) {
    out.push(`| ${pkg.name} | ${pkg.version} |`);
  }

  if (packages.length > 0) {
    out.push('', '## Changes', '');
    for (const pkg of packages) {
      out.push(`### ${pkg.name}`, '');
      const section = (changes.get(pkg.name) ?? '').trim();
      out.push(section.length > 0 ? section : '*Dependency-only update.*', '');
    }
  }

  out.push('## Installation', '', `pnpm add nextrush@${productVersion}`);
  return `${out.join('\n').trimEnd()}\n`;
}

export function compareSemver(a: string, b: string): number {
  const parse = (value: string): number[] => value.split('.', 3).map((part) => Number(part));
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export interface PackageReleaseInfo {
  readonly name: string;
  readonly tagName: string;
  readonly commit: string;
  readonly body: string;
}

export interface Wave {
  readonly commit: string;
  readonly releases: readonly PackageReleaseInfo[];
  readonly productVersion: string | null;
}

export function groupWaves(releases: readonly PackageReleaseInfo[]): Wave[] {
  const byCommit = new Map<string, PackageReleaseInfo[]>();
  for (const release of releases) {
    const bucket = byCommit.get(release.commit) ?? [];
    bucket.push(release);
    byCommit.set(release.commit, bucket);
  }

  const waves: Wave[] = [];
  for (const [commit, bucket] of byCommit) {
    const sorted = [...bucket].sort((a, b) => a.name.localeCompare(b.name));
    const published: PublishedPackage[] = sorted.map((release) => ({
      name: packageNameFromReleaseName(release.name),
      version: extractVersionFromPackageName(release.name) ?? '',
    }));
    waves.push({ commit, releases: sorted, productVersion: deriveProductVersion(published) });
  }

  const sortKeyFor = (wave: Wave): string =>
    wave.productVersion ??
    wave.releases
      .map((release) => extractVersionFromPackageName(release.name) ?? '0.0.0')
      .sort(compareSemver)
      .at(-1) ??
    '0.0.0';

  return waves.sort((a, b) => {
    const aIsProduct = a.productVersion !== null ? 1 : 0;
    const bIsProduct = b.productVersion !== null ? 1 : 0;
    if (aIsProduct !== bIsProduct) return bIsProduct - aIsProduct;
    return compareSemver(sortKeyFor(b), sortKeyFor(a));
  });
}

export interface CanonicalReleasePlan {
  readonly tag: string;
  readonly title: string;
  readonly commit: string;
  readonly productVersion: string;
  readonly packages: readonly PublishedPackage[];
  readonly changes: ReadonlyMap<string, string>;
  readonly highlights: readonly string[];
}

export function buildCanonicalReleasePlans(waves: readonly Wave[]): CanonicalReleasePlan[] {
  const plans: CanonicalReleasePlan[] = [];
  for (const wave of waves) {
    if (!wave.productVersion) continue;
    const packages: PublishedPackage[] = wave.releases.map((release) => ({
      name: packageNameFromReleaseName(release.name),
      version: extractVersionFromPackageName(release.name) ?? 'unknown',
    }));
    const changes = new Map<string, string>(
      wave.releases.map(
        (release) => [packageNameFromReleaseName(release.name), release.body] as const
      )
    );
    const nextrushRelease = wave.releases.find((release) => release.name.startsWith('nextrush@'));
    const highlights = nextrushRelease ? extractMeaningfulBullets(nextrushRelease.body) : [];
    plans.push({
      tag: `v${wave.productVersion}`,
      title: `NextRush v${wave.productVersion}`,
      commit: wave.commit,
      productVersion: wave.productVersion,
      packages,
      changes,
      highlights,
    });
  }
  return plans.sort((a, b) => compareSemver(b.productVersion, a.productVersion));
}
