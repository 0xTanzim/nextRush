export type { PackageCategory, PackageEntry, PackageStatus, PackageTypeBadge } from './package-registry-types';

import { packageRegistryData } from './package-registry-data';
import type { PackageCategory, PackageEntry, PackageStatus } from './package-registry-types';

export const packageRegistry: readonly PackageEntry[] = packageRegistryData;

export const packageRegistryByName: ReadonlyMap<string, PackageEntry> = new Map(
  packageRegistry.map((entry) => [entry.name, entry]),
);

export function getPackageEntry(name: string): PackageEntry | undefined {
  return packageRegistryByName.get(name);
}

export function getPackagesByCategory(category: PackageCategory): readonly PackageEntry[] {
  return packageRegistry.filter((entry) => entry.category === category);
}

export function getPackagesByStatus(status: PackageStatus): readonly PackageEntry[] {
  return packageRegistry.filter((entry) => entry.status === status);
}
