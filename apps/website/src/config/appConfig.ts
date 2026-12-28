import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://nextrush.dev';

const pkg = JSON.parse(readFileSync(resolve(process.cwd(), '../../packages/nextrush/package.json'), 'utf8')) as { version: string };

export const appConfig = {
  name: 'NextRush',
  id: 'nextrush',
  version: pkg.version,
  teamName: 'NextRush Team',
  twitterHandle: '@nextrush',
  siteUrl: SITE_URL,
  repositoryUrl: 'https://github.com/0xTanzim/nextRush',

  skillsSourceRootUrl: 'https://github.com/0xTanzim/nextRush/tree/main/skills',

  og: {
    defaultImage: '/og/og.png',
    defaultImageAbsolute: `${SITE_URL}/og/og.png`,
    width: 1200,
    height: 630,
    alt: 'NextRush — TypeScript backend framework',
  },
  organization: {
    name: 'NextRush',
    url: SITE_URL,
    logo: `${SITE_URL}/logo.png`,
    sameAs: [
      'https://github.com/0xTanzim/nextRush',
      'https://www.linkedin.com/company/nextrush',
      'https://x.com/0xTanzim',
    ],
    founder: {
      '@type': 'Person',
      name: 'Tanzim Hossain',
      alternateName: '0xTanzim',
      url: 'https://0xtanzim.dev',
      sameAs: [
        'https://github.com/0xTanzim',
        'https://www.linkedin.com/in/0xtanzim/',
        'https://x.com/0xTanzim',
      ],
    },
  },
  paths: {
    docs: '/docs',
    llmTxt: '/llm.txt',
    llmsTxt: '/llms.txt',
    llmsFullTxt: '/llms-full.txt',
    llmsFunctionalTxt: '/llms-functional.txt',
    llmsClassTxt: '/llms-class.txt',
    axJson: '/ax.json',
    errorsJson: '/errors.json',
    skillsJson: '/skills.json',
    mcpJson: '/mcp.json',
    agentSpecJson: '/agent-spec.json',
    markdownApiPrefix: '/api/mdx',
  },
  llms: {
    summary:
      'A runtime-independent, Web-Standards-first TypeScript backend framework (Bun-first, Node >= 24, Edge, Lambda, Deno) with zero runtime dependencies in core packages.',
    intro:
      `NextRush v${pkg.version} is a TypeScript-first, multi-runtime backend framework with strictly separated Functional (\`nextrush\`) and Class-Based (\`nextrush/class\`) tracks, structured \`nextrush.error.v1\` diagnostics, and zero \`node:*\` imports in core packages.`,
    sectionTitles: {
      'getting-started': 'Getting Started',
      concepts: 'Core Concepts',
      guides: 'Guides',
      examples: 'Examples',
      recipes: 'Recipes',
      reference: 'API Reference',
      errors: 'Error Reference',
      production: 'Production',
      architecture: 'Architecture',
      community: 'Community',
      help: 'Help',
    },
  },
} as const;

export function toAbsoluteUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${appConfig.siteUrl}${normalizedPath}`;
}

export const appEndpoints = {
  docs: toAbsoluteUrl(appConfig.paths.docs),
  llmTxt: toAbsoluteUrl(appConfig.paths.llmTxt),
  llmsTxt: toAbsoluteUrl(appConfig.paths.llmsTxt),
  llmsFullTxt: toAbsoluteUrl(appConfig.paths.llmsFullTxt),
  llmsFunctionalTxt: toAbsoluteUrl(appConfig.paths.llmsFunctionalTxt),
  llmsClassTxt: toAbsoluteUrl(appConfig.paths.llmsClassTxt),
  axJson: toAbsoluteUrl(appConfig.paths.axJson),
  errorsJson: toAbsoluteUrl(appConfig.paths.errorsJson),
  skillsJson: toAbsoluteUrl(appConfig.paths.skillsJson),
  mcpJson: toAbsoluteUrl(appConfig.paths.mcpJson),
  agentSpecJson: toAbsoluteUrl(appConfig.paths.agentSpecJson),
} as const;
