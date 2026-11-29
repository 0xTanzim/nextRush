import { createMDX } from 'fumadocs-mdx/next';
import type { NextConfig } from 'next';

const withMDX = createMDX();

const basePath = process.env.NEXTRUSH_DOCS_BASE_PATH ?? '';
const normalizedBasePath =
  basePath && basePath !== '/' ? (basePath.startsWith('/') ? basePath : `/${basePath}`) : '';

const config: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  poweredByHeader: false,
  reactStrictMode: true,
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  typescript: {
    // Typechecking runs via `pnpm --filter website typecheck` (`bun check --no-script`),
    // avoiding a duplicate OOM-prone typecheck pass during `next build`.
    ignoreBuildErrors: true,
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
