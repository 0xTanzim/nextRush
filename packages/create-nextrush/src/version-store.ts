import { ScaffoldError } from './errors.js';

let versionMap: ReadonlyMap<string, string> = new Map();

export function setVersionMap(versions: ReadonlyMap<string, string>): void {
  versionMap = versions;
}

export function getPackageRange(pkgName: string): string {
  const range = versionMap.get(pkgName);
  if (!range) {
    throw new ScaffoldError(
      'SCAFFOLD_VERSION_NOT_LOADED',
      `No resolved version for package "${pkgName}" — it was not included in the resolveVersions() call for this scaffold. Add it to REQUIRED_PACKAGE_NAMES in index.ts.`
    );
  }
  return range;
}

export function setVersions(versions: Record<string, string>): void {
  versionMap = new Map(Object.entries(versions));
}

export function setPackageVersion(pkgName: string, range: string): void {
  versionMap = new Map([...versionMap, [pkgName, range]]);
}
