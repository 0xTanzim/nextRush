import { getAllPossiblePackageNames } from '../templates/index.js';
import { setVersions } from '../version-store.js';

export function seedAllPackageVersions(range: string): void {
  const versions: Record<string, string> = {};
  for (const pkgName of getAllPossiblePackageNames()) {
    versions[pkgName] = range;
  }
  setVersions(versions);
}
