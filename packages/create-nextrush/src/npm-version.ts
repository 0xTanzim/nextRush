import { ScaffoldError } from './errors.js';

declare const __FALLBACK_VERSIONS__: Record<string, string> | undefined;

const DEV_FALLBACK_VERSIONS: Record<string, string> = {
  nextrush: '^5.0.0-beta.3',
  '@nextrush/types': '^5.0.0-beta.3',
  '@nextrush/class': '^2.0.0-beta.5',
  '@nextrush/dev': '^2.0.0-beta.3',
  '@nextrush/cors': '^4.2.1-beta.3',
  '@nextrush/body-parser': '^4.3.1-beta.3',
  '@nextrush/helmet': '^5.0.0-beta.3',
  '@nextrush/rate-limit': '^2.0.0-beta.3',
  '@nextrush/compression': '^3.1.2-beta.3',
  '@nextrush/request-id': '^2.0.0-beta.3',
  '@nextrush/adapter-bun': '^2.0.0-beta.0',
  '@nextrush/adapter-deno': '^2.0.0-beta.0',
};

const FALLBACK_VERSIONS: Record<string, string> = (() => {
  try {
    // __FALLBACK_VERSIONS__ is injected as a JS expression by tsdown define, not a JSON string.
    return typeof __FALLBACK_VERSIONS__ !== 'undefined' ? __FALLBACK_VERSIONS__ : DEV_FALLBACK_VERSIONS;
  } catch {
    return DEV_FALLBACK_VERSIONS;
  }
})();

const DEFAULT_REGISTRY = 'https://registry.npmjs.org';
const PROBE_TIMEOUT_MS = 5000;

function resolveRegistry(): string {
  const configured = process.env.npm_config_registry;
  if (configured && configured.trim().length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return DEFAULT_REGISTRY;
}

async function fetchLatestVersion(pkg: string, registry: string): Promise<string> {
  try {
    const encodedPkg = pkg.startsWith('@') ? pkg.replaceAll('/', '%2F') : pkg;
    const res = await fetch(`${registry}/${encodedPkg}/latest`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!res.ok) return '';
    const data = (await res.json()) as { version?: string };
    return data.version ?? '';
  } catch {
    return '';
  }
}

export async function resolveVersions(
  packageNames: readonly string[],
  options: { offline?: boolean } = {}
): Promise<{ versions: Map<string, string>; offline: boolean }> {
  if (options.offline) {
    const fallback = new Map<string, string>();
    for (const pkg of packageNames) {
      const range = FALLBACK_VERSIONS[pkg];
      if (!range) {
        throw new ScaffoldError(
          'SCAFFOLD_VERSION_OFFLINE_MISSING',
          `Unable to resolve a version for package "${pkg}" in offline mode: no fallback entry exists for it. This usually means a new package was added to the scaffolder without adding it to the fallback map in tsdown.config.ts.`
        );
      }
      fallback.set(pkg, range);
    }
    return { versions: fallback, offline: true };
  }

  const registry = resolveRegistry();
  const results = await Promise.all(
    packageNames.map(async (pkg) => {
      const liveVersion = await fetchLatestVersion(pkg, registry);
      if (liveVersion) {
        return [pkg, `^${liveVersion}`] as const;
      }
      const fallback = FALLBACK_VERSIONS[pkg];
      if (!fallback) {
        throw new ScaffoldError(
          'SCAFFOLD_VERSION_UNRESOLVED',
          `Unable to resolve a version for package "${pkg}": the registry probe failed and no fallback entry exists for it. This usually means a new package was added to the scaffolder without adding it to the fallback map in tsdown.config.ts.`
        );
      }
      return [pkg, fallback] as const;
    })
  );

  return { versions: new Map(results), offline: false };
}
