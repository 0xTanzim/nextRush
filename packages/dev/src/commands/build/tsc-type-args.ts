import { detectProjectRuntime } from '../dev-helpers.js';
import {
  exists,
  getCwd,
  initFsSync,
  readFile,
  resolvePath,
  type Runtime,
} from '../../runtime/index.js';

const TYPE_PACKAGE_BY_RUNTIME: Partial<Record<Runtime, string>> = {
  node: 'node',
  bun: 'bun-types',
};

async function isTypePackageInstalled(cwd: string, typePackage: string): Promise<boolean> {
  const packagePath =
    typePackage === 'bun-types'
      ? resolvePath(cwd, 'node_modules', typePackage)
      : resolvePath(cwd, 'node_modules', '@types', typePackage);
  return exists(packagePath);
}

export async function resolveDeclarationTypePackage(cwd: string = getCwd()): Promise<string | undefined> {
  await initFsSync();

  const tsconfigPath = resolvePath(cwd, 'tsconfig.json');
  if (await exists(tsconfigPath)) {
    try {
      const raw = await readFile(tsconfigPath);
      const tsconfig = JSON.parse(raw) as { compilerOptions?: { types?: unknown } };
      if (Array.isArray(tsconfig.compilerOptions?.types)) {
        return undefined;
      }
    } catch {
      void 0;
    }
  }

  const typePackage = TYPE_PACKAGE_BY_RUNTIME[detectProjectRuntime(cwd)];
  if (!typePackage) {
    return undefined;
  }
  return (await isTypePackageInstalled(cwd, typePackage)) ? typePackage : undefined;
}
