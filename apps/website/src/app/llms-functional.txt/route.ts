import { appConfig, appEndpoints, toAbsoluteUrl } from '@/config/appConfig';
import { getLLMText, source } from '@/lib/source';

export const dynamic = 'force-static';
export const revalidate = false;

const CLASS_ONLY_SLUGS = new Set([
  'concepts/cls',
  'concepts/dependency-injection',
  'concepts/exception-filters',
  'concepts/guards',
  'concepts/interceptors',
  'concepts/lifecycle',
  'concepts/modules',
]);

const EXTRA_FUNCTIONAL_SLUGS = new Set([
  'getting-started/cli',
  'guides/ax-agent-workflow',
  'errors/index',
  'reference/core',
  'reference/errors',
  'reference/nextrush',
  'reference/router',
  'reference/runtime',
  'reference/types',
  'reference/validation',
  'reference/security',
  'reference/cors',
  'reference/csrf',
  'reference/helmet',
  'reference/rate-limit',
  'reference/body-parser',
  'reference/compression',
  'reference/cookies',
  'reference/form-data',
  'reference/stream',
  'reference/events',
  'reference/ax',
  'reference/dev',
  'reference/testing',
]);

function normalizeSlug(slugs: string[]): string {
  return slugs.join('/') || 'index';
}

export async function GET() {
  const allPages = source.getPages();
  const pages = allPages
    .filter((page) => {
      const slug = normalizeSlug(page.slugs);
      if (CLASS_ONLY_SLUGS.has(slug)) return false;
      if (slug.startsWith('reference/class')) return false;
      if (EXTRA_FUNCTIONAL_SLUGS.has(slug)) return true;
      if (slug === 'errors' && page.slugs.length === 1) return true;
      if (slug.startsWith('reference/platforms/')) return true;
      if (slug.startsWith('concepts/') || slug.startsWith('getting-started')) return true;
      return false;
    })
    .toSorted((a, b) => a.url.localeCompare(b.url));

  const sections: string[] = [
    `# ${appConfig.name} v${appConfig.version} — Functional Track (Pure)`,
    '',
    '> Pure Functional NextRush bundle (`createApp`, `createRouter`, `(ctx, next) => await next()`). Zero class decorators or DI container syntax. Runtime priority: Bun -> Node >= 24 -> Edge -> Lambda -> Deno.',
    '',
    '## Functional Track Rules (DO / DON\'T)',
    '',
    '- **DO** use `createApp()`, `createRouter()`, and `(ctx, next) => await next()` middleware.',
    '- **DO** register `app.use(errorHandler())` before routes and mounts.',
    '- **DO** read headers with `ctx.get(name)` — never call `ctx.headers.get(name)`.',
    '- **DO** keep your app core and middleware free of `node:*`, `process`, `Buffer`, `Deno`, and `Bun` imports.',
    '- **DON\'T** import `nextrush/class`, `@Controller`, `@Service`, `@Module`, or DI decorators.',
    '- **DON\'T** call unbounded `request.arrayBuffer()` on untrusted payloads.',
    '',
    '## Adapter Matrix',
    '',
    '| Host | Package |',
    '| --- | --- |',
    '| Bun (primary) | `@nextrush/adapter-bun` |',
    '| Node >= 24 | `@nextrush/adapter-node` (bundled in `nextrush`) |',
    '| Edge Workers | `@nextrush/adapter-edge` |',
    '| Lambda / Serverless | `@nextrush/adapter-serverless` |',
    '| Deno | `@nextrush/adapter-deno` |',
    '| Next.js App Router | `@nextrush/adapter-nextjs` |',
    '',
    `## Error Contract (\`nextrush.error.v1\` & RFC 9457)`,
    '',
    `- Core emits \`nextrush.error.v1\` JSON natively with stable \`code\` fields (branch on \`code\`, not \`message\`).`,
    `- Full 41-code catalog: ${appEndpoints.errorsJson} | Docs: ${toAbsoluteUrl('/docs/errors')}`,
    '- For external AI-agent APIs requiring RFC 9457 `application/problem+json`, wrap `nextrush.error.v1` at the error-handler boundary.',
    '',
    `AX Manifest: ${appEndpoints.axJson}`,
    '',
    '---',
  ];

function stripOppositeTrackBlocks(markdown: string): string {
  const re = /@Controller\b|@Module\b|from\s+['"]nextrush\/class['"]|\bregisterControllers\b/;
  const lines = markdown.split('\n');
  const out: string[] = [];
  let inFence = false;
  let block: string[] = [];
  for (const line of lines) {
    if (/^```/.test(line.trimStart())) {
      if (inFence) {
        block.push(line);
        if (!re.test(block.join('\n'))) out.push(...block);
        block = [];
        inFence = false;
      } else {
        inFence = true;
        block = [line];
      }
      continue;
    }
    if (inFence) block.push(line);
    else out.push(line);
  }
  if (inFence && block.length > 0 && !re.test(block.join('\n'))) out.push(...block);
  return out.join('\n');
}

  for (const page of pages) {
    try {
      sections.push(stripOppositeTrackBlocks(await getLLMText(page, 'fn')));
    } catch {
      sections.push(`# ${page.data.title}\n\nSource: ${toAbsoluteUrl(page.url)}`);
    }
  }

  return new Response(sections.join('\n\n').replace(/\n{3,}/g, '\n\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
