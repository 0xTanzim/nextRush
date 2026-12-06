/**
 * Which version of each framework was actually measured.
 *
 * Pure: callers supply the installed `devDependencies`, the Node version, and the
 * workspace version, so this never guesses from the filesystem. A framework whose
 * package is absent is omitted rather than reported as an unknown version — the
 * report then says "not recorded" instead of implying a value it does not have.
 */

import { FRAMEWORKS } from '../../catalog/frameworks.js';

const declared = (spec) => spec && !String(spec).startsWith('catalog:') && !String(spec).startsWith('workspace:');

export function versionPackagesOf(frameworks = FRAMEWORKS) {
  return [
    ...new Set(
      Object.values(frameworks)
        .map((framework) => framework.version?.package)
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

  for (const [frameworkId, framework] of Object.entries(frameworks)) {
    const source = framework.version ?? {};

    if (source.package) {
      const resolved = installedVersions[source.package];
      const spec = devDependencies[source.package];
      if (resolved) versions[frameworkId] = String(resolved);
      else if (declared(spec)) versions[frameworkId] = String(spec).replace(/^[\^~]/, '');
    } else if (source.runtime) {
      const resolved = runtimeVersionOf[source.runtime];
      if (resolved) versions[frameworkId] = `${source.label ?? source.runtime} v${String(resolved).replace(/^v/, '')}`;
    } else if (source.workspace && nextrushVersion) {
      versions[frameworkId] = `${nextrushVersion} (workspace)`;
    }
  }

  return versions;
}
