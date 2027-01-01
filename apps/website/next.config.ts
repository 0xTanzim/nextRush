import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createMDX } from 'fumadocs-mdx/next';
import type { NextConfig } from 'next';

const nextrushPkg = JSON.parse(
  readFileSync(resolve(process.cwd(), '../../packages/nextrush/package.json'), 'utf8'),
) as { version: string };

const withMDX = createMDX({
  macro: { include: ['src/lib/**/*.ts'] },
});

const basePath = process.env.NEXTRUSH_DOCS_BASE_PATH ?? '';
const normalizedBasePath =
  basePath && basePath !== '/' ? (basePath.startsWith('/') ? basePath : `/${basePath}`) : '';

const config: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  poweredByHeader: false,
  reactStrictMode: true,
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  env: {
    NEXT_PUBLIC_APP_VERSION: nextrushPkg.version,
    NEXT_PUBLIC_BASE_PATH: normalizedBasePath,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  experimental: {
    memoryBasedWorkersCount: true,
    cpus: 2,
    turbopackGc: true,
    optimizePackageImports: [
      'lucide-react',
      'fumadocs-ui',
      'fumadocs-core',
      '@radix-ui/react-popover',
    ],
  },
  ...(normalizedBasePath
    ? {
        basePath: normalizedBasePath,
        assetPrefix: `${normalizedBasePath}/`,
      }
    : null),
};

export default withMDX(config);
