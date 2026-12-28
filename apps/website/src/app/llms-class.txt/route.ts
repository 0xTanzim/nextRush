import { appConfig, appEndpoints, toAbsoluteUrl } from '@/config/appConfig';
import { getLLMText, source } from '@/lib/source';

export const dynamic = 'force-static';
export const revalidate = false;

const CLASS_SLUGS = new Set([
  'getting-started/overview',
  'getting-started/installation',
  'getting-started/quick-start',
  'getting-started/cli',
  'getting-started/runtime/decision-guide',
  'guides/ax-agent-workflow',
  'errors/index',
  'concepts/cls',
  'concepts/dependency-injection',
  'concepts/exception-filters',
  'concepts/guards',
  'concepts/interceptors',
  'concepts/lifecycle',
  'concepts/modules',
  'concepts/routing',
  'concepts/middleware',
  'concepts/context',
  'concepts/errors',
  'reference/validation',
  'reference/security',
  'reference/ax',
  'reference/dev',
]);

function normalizeSlug(slugs: string[]): string {
  return slugs.join('/') || 'index';
}

export async function GET() {
  const pages = source
    .getPages()
    .filter((page) => {
      const slug = normalizeSlug(page.slugs);
      if (CLASS_SLUGS.has(slug)) return true;
      if (slug === 'errors' && page.slugs.length === 1) return true;
      if (slug.startsWith('reference/class')) return true;
      if (slug.startsWith('reference/platforms/')) return true;
      return false;
    })
    .toSorted((a, b) => a.url.localeCompare(b.url));

  const sections: string[] = [
    `# ${appConfig.name} v${appConfig.version} — Class-Based Track (Pure)`,
    '',
    '> Pure Class-Based NextRush bundle (`nextrush/class`, `@Controller`, `@Get`, `static readonly inject` with zero `reflect-metadata`, `experimentalDecorators: true`). Runtime priority: Bun -> Node >= 24 -> Edge -> Lambda -> Deno.',
    '',
    '## Class-Based Track Rules (DO / DON\'T)',
    '',
    '- **DO** declare constructor dependencies with `static readonly inject = [...] as const`.',
    '- **DO** use singular decorators: `@UseGuard`, `@UseInterceptor`, `@UseFilter`.',
    '- **DO** register `app.use(errorHandler())` before `registerControllers()`.',
    '- **DO** read headers with `ctx.get(name)` — never call `ctx.headers.get(name)`.',
    '- **DON\'T** import `reflect-metadata` or enable `emitDecoratorMetadata`.',
    '- **DON\'T** use plural NestJS decorator names (`@UseGuards`, `@UseInterceptors`, `@UseFilters`).',
    '- **DON\'T** import default `@nextrush/cls` on Edge Workers — use `@nextrush/cls/edge`.',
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
  const re = /\bcreateRouter\s*\(/;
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
      sections.push(stripOppositeTrackBlocks(await getLLMText(page, 'cls')));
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
