import type { Runtime, Style } from './types.js';

export type ResolvePolicy = 'latest-compatible' | 'toolchain' | (string & {});

export interface ManifestEntry {
  readonly scope: 'dependency' | 'devDependency';
  readonly runtimes?: readonly Runtime[];
  readonly templates?: readonly Style[];
  readonly resolve: ResolvePolicy;
}

export function defineDependencies(entries: Record<string, ManifestEntry>): Record<string, ManifestEntry> {
  return entries;
}

export const dependencyManifest = defineDependencies({
  nextrush: { scope: 'dependency', resolve: 'latest-compatible' },
  oxlint: { scope: 'devDependency', resolve: 'toolchain' },
  dotenv: { scope: 'dependency', runtimes: ['node', 'bun'], resolve: 'toolchain' },
  '@nextrush/class': { scope: 'dependency', templates: ['class-based', 'full'], resolve: 'latest-compatible' },
  '@nextrush/dev': { scope: 'devDependency', resolve: 'latest-compatible' },
  '@nextrush/types': { scope: 'devDependency', resolve: 'latest-compatible' },
  typescript: { scope: 'devDependency', resolve: 'toolchain' },
  vitest: { scope: 'devDependency', resolve: 'toolchain' },
  '@types/node': { scope: 'devDependency', runtimes: ['node', 'bun'], resolve: 'toolchain' },
});

export function getManifestPackageNames(): string[] {
  return Object.keys(dependencyManifest);
}
