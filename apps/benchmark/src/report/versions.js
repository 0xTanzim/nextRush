import { FRAMEWORKS } from '../../catalog/frameworks.js';

const declared = (spec) => spec && !String(spec).startsWith('catalog:') && !String(spec).startsWith('workspace:');

export function versionPackagesOf(frameworks = FRAMEWORKS) {
  return [
    ...new Set(
      Object.values(frameworks)
        .flatMap((framework) => framework.version?.packages ?? (framework.version?.package ? [framework.version.package] : []))
        .filter(Boolean)
    ),
  ];
}

export function resolveFrameworkVersions({
  frameworks = FRAMEWORKS,
  devDependencies = {},
  installedVersions = {},
  runtimeVersions = {},
  nodeVersion = null,
  bunVersion = null,
  nextrushVersion = null,
} = {}) {
  const versions = {};
  const runtimeVersionOf = { node: nodeVersion, bun: bunVersion, ...runtimeVersions };

  const resolvePkg = (pkg) => {
    const resolved = installedVersions[pkg];
    if (resolved) return String(resolved);
    const spec = devDependencies[pkg];
    return declared(spec) ? String(spec).replace(/^[\^~]/, '') : null;
  };

  for (const [frameworkId, framework] of Object.entries(frameworks)) {
    const source = framework.version ?? {};

    if (Array.isArray(source.packages) && source.packages.length > 1) {
      const resolvedPairs = source.packages
        .map((pkg) => {
          const v = resolvePkg(pkg);
          return v ? { pkg, v } : null;
        })
        .filter(Boolean);
      if (resolvedPairs.length === 1) versions[frameworkId] = resolvedPairs[0].v;
      else if (resolvedPairs.length > 1) {
        versions[frameworkId] = resolvedPairs.map(({ pkg, v }) => `${pkg}@${v}`).join(' + ');
      }
    } else if (source.package) {
      const v = resolvePkg(source.package);
      if (v) versions[frameworkId] = v;
    } else if (source.runtime) {
      const resolved = runtimeVersionOf[source.runtime];
      if (resolved) versions[frameworkId] = `${source.label ?? source.runtime} v${String(resolved).replace(/^v/, '')}`;
    } else if (source.workspace && nextrushVersion) {
      versions[frameworkId] = `${nextrushVersion} (workspace)`;
    }
  }

  return versions;
}
