import { importFromEntry } from './import-from-entry.js';

interface ClassPackage {
  readonly getModuleMetadata?: (target: object) => unknown;
  readonly registerModuleAsync?: (app: unknown, mod: unknown) => Promise<unknown>;
}

interface ShutdownCapable {
  readonly shutdown?: () => Promise<unknown>;
}

export interface BootstrappedModule {
  readonly app: unknown;
  readonly registered: unknown;
  readonly shutdown: () => Promise<unknown>;
}

async function createBootstrapApp(absPath: string): Promise<unknown> {
  try {
    const nextrushPkg = await importFromEntry<{ createApp: () => unknown }>(absPath, 'nextrush');
    return nextrushPkg.createApp();
  } catch {
    try {
      const [corePkg, routerPkg] = await Promise.all([
        importFromEntry<{ createApp: (opts?: { router?: unknown }) => unknown }>(absPath, '@nextrush/core'),
        importFromEntry<{ createRouter: () => unknown }>(absPath, '@nextrush/router'),
      ]);
      return corePkg.createApp({ router: routerPkg.createRouter() });
    } catch {
      return { route() { return undefined; } };
    }
  }
}

export async function bootstrapModuleClass(absPath: string, candidate: unknown): Promise<BootstrappedModule | undefined> {
  if (typeof candidate !== 'function') return undefined;
  const classPkg = await importFromEntry<ClassPackage>(absPath, '@nextrush/class');
  if (!classPkg.getModuleMetadata?.(candidate) || typeof classPkg.registerModuleAsync !== 'function') {
    return undefined;
  }
  const app = await createBootstrapApp(absPath);
  const registered = await classPkg.registerModuleAsync(app, candidate);
  return {
    app,
    registered,
    shutdown: () => {
      const capable = registered as ShutdownCapable;
      return capable.shutdown?.() ?? Promise.resolve(undefined);
    },
  };
}
