import type { MiddlewarePreset, Runtime, Style } from './types.js';
import { getPackageRange } from './version-store.js';

declare const __VERSION__: string;
export const NEXTRUSH_VERSION: string = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';

export const STYLES: readonly Style[] = ['functional', 'class-based', 'full'];
export const RUNTIMES: readonly Runtime[] = ['node', 'bun', 'deno'];
export const MIDDLEWARE_PRESETS: readonly MiddlewarePreset[] = ['minimal', 'api', 'full'];

export const DEFAULT_STYLE: Style = 'functional';
export const DEFAULT_RUNTIME: Runtime = 'node';
export const DEFAULT_MIDDLEWARE: MiddlewarePreset = 'api';

export const runtimePolicy = {
  node: {
    minMajor: 24,
  },
} as const;

export const MIN_NODE_MAJOR: number = runtimePolicy.node.minMajor;

export const MIDDLEWARE_PACKAGE_NAMES: Record<MiddlewarePreset, readonly string[]> = {
  minimal: [],
  api: ['@nextrush/cors', '@nextrush/body-parser', '@nextrush/helmet'],
  full: [
    '@nextrush/cors',
    '@nextrush/body-parser',
    '@nextrush/helmet',
    '@nextrush/rate-limit',
    '@nextrush/compression',
    '@nextrush/request-id',
  ],
};

export function getMiddlewarePackages(): Record<MiddlewarePreset, Record<string, string>> {
  const result: Record<MiddlewarePreset, Record<string, string>> = { minimal: {}, api: {}, full: {} };
  for (const preset of MIDDLEWARE_PRESETS) {
    for (const pkgName of MIDDLEWARE_PACKAGE_NAMES[preset]) {
      result[preset][pkgName] = getPackageRange(pkgName);
    }
  }
  return result;
}

export const MIDDLEWARE_IMPORTS: Record<MiddlewarePreset, string> = {
  minimal: '',
  api: [
    "import { cors } from '@nextrush/cors';",
    "import { json } from '@nextrush/body-parser';",
    "import { helmet } from '@nextrush/helmet';",
  ].join('\n'),
  full: [
    "import { cors } from '@nextrush/cors';",
    "import { json } from '@nextrush/body-parser';",
    "import { helmet } from '@nextrush/helmet';",
    "import { rateLimit } from '@nextrush/rate-limit';",
    "import { compression } from '@nextrush/compression';",
    "import { requestId } from '@nextrush/request-id';",
  ].join('\n'),
};

export const MIDDLEWARE_SETUP: Record<MiddlewarePreset, string> = {
  minimal: '',
  api: ['app.use(cors());', 'app.use(helmet());', 'app.use(json());'].join('\n'),
  full: [
    'app.use(cors());',
    'app.use(helmet());',
    'app.use(json());',
    'app.use(rateLimit());',
    'app.use(compression());',
    'app.use(requestId());',
  ].join('\n'),
};

export const ADAPTER_PACKAGE_NAMES: Record<Runtime, string | undefined> = {
  node: undefined,
  bun: '@nextrush/adapter-bun',
  deno: '@nextrush/adapter-deno',
};

export function getAdapterPackages(): Record<Runtime, Record<string, string>> {
  const result: Record<Runtime, Record<string, string>> = { node: {}, bun: {}, deno: {} };
  for (const runtime of RUNTIMES) {
    const pkgName = ADAPTER_PACKAGE_NAMES[runtime];
    if (pkgName) {
      result[runtime][pkgName] = getPackageRange(pkgName);
    }
  }
  return result;
}

export const PACKAGE_NAME_REGEX = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
