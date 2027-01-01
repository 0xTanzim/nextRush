import { DOCS_GETTING_STARTED } from '@/lib/docs-links';

export interface PackageLinks {
  readonly guide?: string;
  readonly reference?: string;
}

export const packageLinks: Readonly<Record<string, PackageLinks>> = {

  nextrush: { reference: '/docs/reference/nextrush', guide: DOCS_GETTING_STARTED },
  '@nextrush/core': { reference: '/docs/reference/core', guide: '/docs/concepts/application' },
  '@nextrush/router': { reference: '/docs/reference/router', guide: '/docs/concepts/routing' },
  '@nextrush/types': { reference: '/docs/reference/types' },
  '@nextrush/errors': {
    reference: '/docs/reference/errors',
    guide: '/docs/guides/api-development/error-handling',
  },
  '@nextrush/runtime': {
    reference: '/docs/reference/runtime',
    guide: '/docs/concepts/runtime-compatibility',
  },
  '@nextrush/stream': { reference: '/docs/reference/stream' },

  '@nextrush/class': { reference: '/docs/reference/class', guide: '/docs/concepts/dependency-injection' },
  '@nextrush/di': { reference: '/docs/reference/class/di', guide: '/docs/concepts/dependency-injection' },
  '@nextrush/cls': { reference: '/docs/reference/class/cls', guide: '/docs/concepts/cls' },
  '@nextrush/testing': { guide: '/docs/guides/testing/testing' },

  '@nextrush/auth': { reference: '/docs/auth/reference', guide: '/docs/auth' },
  '@nextrush/tenancy': { reference: '/docs/tenancy/reference', guide: '/docs/tenancy' },
  '@nextrush/helmet': { reference: '/docs/reference/helmet', guide: '/docs/guides/security/security' },
  '@nextrush/cors': { reference: '/docs/reference/cors', guide: '/docs/guides/security/security' },
  '@nextrush/csrf': { reference: '/docs/reference/csrf', guide: '/docs/guides/security/security' },
  '@nextrush/rate-limit': {
    reference: '/docs/reference/rate-limit',
    guide: '/docs/guides/security/security',
  },

  '@nextrush/body-parser': { reference: '/docs/reference/body-parser' },
  '@nextrush/form-data': {
    reference: '/docs/reference/form-data',
    guide: '/docs/guides/data/file-upload',
  },
  '@nextrush/cookies': { reference: '/docs/reference/cookies' },
  '@nextrush/validation': {
    reference: '/docs/reference/validation',
    guide: '/docs/guides/api-development/validation',
  },

  '@nextrush/compression': { reference: '/docs/reference/compression' },
  '@nextrush/static': { reference: '/docs/reference/static' },
  '@nextrush/template': { reference: '/docs/reference/template' },
  '@nextrush/openapi': { reference: '/docs/reference/openapi' },

  '@nextrush/logger': { reference: '/docs/reference/logger' },
  '@nextrush/request-id': { reference: '/docs/reference/request-id' },
  '@nextrush/health': { reference: '/docs/reference/health' },
  '@nextrush/telemetry': { reference: '/docs/reference/observe' },
  '@nextrush/otel': { reference: '/docs/reference/otel' },
  '@nextrush/profiler': { reference: '/docs/reference/profiler' },

  '@nextrush/events': { reference: '/docs/reference/events' },
  '@nextrush/websocket': {
    reference: '/docs/reference/websocket',
    guide: '/docs/guides/communication/websocket',
  },

  '@nextrush/adapter-node': { reference: '/docs/reference/platforms/node' },
  '@nextrush/adapter-bun': { reference: '/docs/reference/platforms/bun' },
  '@nextrush/adapter-deno': { reference: '/docs/reference/platforms/deno' },
  '@nextrush/adapter-edge': { reference: '/docs/reference/platforms/edge' },
  '@nextrush/adapter-serverless': { reference: '/docs/reference/platforms/serverless' },

  '@nextrush/dev': { reference: '/docs/reference/dev', guide: '/docs/guides/api-development/dev-tools' },
  'create-nextrush': { guide: DOCS_GETTING_STARTED },
} as const;

export function getPackageLinks(name: string): PackageLinks {
  return packageLinks[name] ?? {};
}
