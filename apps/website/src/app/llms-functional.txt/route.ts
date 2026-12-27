import { appConfig, toAbsoluteUrl } from '@/config/appConfig';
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

export async function GET() {
  const pages = source
    .getPages()
    .filter((page) => {
      const slug = page.slugs.join('/');
      if (CLASS_ONLY_SLUGS.has(slug)) return false;
      if (slug.startsWith('concepts/') || slug.startsWith('getting-started')) return true;
      return false;
    })
    .toSorted((a, b) => a.url.localeCompare(b.url));

  const sections: string[] = [
    `# ${appConfig.name} v${appConfig.version} — Functional Track (Pure)`,
    '',
    '> Pure Functional NextRush bundle (`createApp`, `createRouter`, `(ctx, next) => await next()`). Zero class decorators or DI container syntax. Runtime priority: Bun -> Node >= 24 -> Edge -> Lambda -> Deno.',
    '',
    '---',
  ];

  for (const page of pages) {
    try {
      sections.push(await getLLMText(page, 'fn'));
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
