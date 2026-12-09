import { packageRegistryDataPart1 } from './package-registry-data-1';
import { packageRegistryDataPart2 } from './package-registry-data-2';
import type { PackageEntry } from './package-registry-types';

export const packageRegistryData: readonly PackageEntry[] = [
  ...packageRegistryDataPart1,
  ...packageRegistryDataPart2,
];
