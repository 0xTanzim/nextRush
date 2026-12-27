import { appConfig, toAbsoluteUrl } from '@/config/appConfig';
import { getLLMText, source } from '@/lib/source';

export const dynamic = 'force-static';
export const revalidate = false;

const CLASS_SLUGS = new Set([
  'getting-started/overview',
  'getting-started/installation',
  'getting-started/quick-start',
  'getting-started/runtime/decision-guide',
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
]);

export async function GET() {
  const pages = source
    .getPages()
    .filter((page) => CLASS_SLUGS.has(page.slugs.join('/')))
    .toSorted((a, b) => a.url.localeCompare(b.url));

  const sections: string[] = [
    `# ${appConfig.name} v${appConfig.version} — Class-Based Track (Pure)`,
    '',
    '> Pure Class-Based NextRush bundle (`nextrush/class`, `@Controller`, `@Get`, `static readonly inject` with zero `reflect-metadata`, `experimentalDecorators: true`). Runtime priority: Bun -> Node >= 24 -> Edge -> Lambda -> Deno.',
    '',
    '---',
  ];

  for (const page of pages) {
    try {
      sections.push(await getLLMText(page, 'cls'));
    } catch {
      sections.push(`# ${page.data.title}\n\nSource: ${toAbsoluteUrl(page.url)}`);
    }
  }

  return new Response(sections.join('\n\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  });
}
