import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BlogIndexClient, type BlogPostSummary } from '@/components/blog/blog-index-client';
import { toAbsoluteUrl } from '@/config/appConfig';
import { blogSource } from '@/lib/source';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Engineering Blog',
  description: 'Architecture deep dives, release notes, compiler internals, and verified benchmarks for NextRush.',
  alternates: {
    canonical: toAbsoluteUrl('/blog'),
  },
};

function formatDate(date: string): string {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function estimateReadingMinutes(slug: string): number {
  try {
    const raw = readFileSync(join(process.cwd(), 'content', 'blog', `${slug}.mdx`), 'utf8');
    const words = raw.replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter(Boolean).length;
    return Math.max(2, Math.round(words / 210));
  } catch {
    return 4;
  }
}

export default function BlogPage() {
  const posts: BlogPostSummary[] = blogSource
    .getPages()
    .slice()
    .sort((a, b) => new Date(b.data.date).getTime() - new Date(a.data.date).getTime())
    .map((page) => {
      const slug = page.slugs[0] ?? '';
      return {
        slug,
        url: page.url,
        title: page.data.title,
        description: page.data.description ?? '',
        date: page.data.date,
        formattedDate: formatDate(page.data.date),
        author: page.data.author,
        tags: page.data.tags,
        readingMinutes: estimateReadingMinutes(slug),
      };
    });

  return (
    <main className="min-h-[80vh] bg-fd-background">
      <div className="border-b border-fd-border/80 bg-gradient-to-b from-[color-mix(in_srgb,var(--color-fd-primary)_7%,var(--color-fd-background))] to-fd-background">
        <div className="mx-auto w-full max-w-[1600px] px-5 py-12 sm:px-8 lg:px-10 md:py-16">
          <div className="grid grid-cols-12 items-end gap-6">
            <div className="col-span-12 lg:col-span-8">
              <span className="inline-flex items-center rounded-full border border-fd-primary/30 bg-fd-primary/10 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-fd-primary">
                NextRush Engineering
              </span>
              <h1 className="mt-4 text-balance text-3xl font-bold tracking-tight text-fd-foreground sm:text-4xl lg:text-5xl">
                Architecture, compiler &amp; release notes
              </h1>
              <p className="mt-4 max-w-2xl text-pretty text-base leading-relaxed text-fd-muted-foreground sm:text-lg">
                Deep dives into CompiledAppIR, runtime performance, security boundaries, and verified v5 decisions.
              </p>
            </div>
            <div className="col-span-12 flex items-center gap-3 text-xs text-fd-muted-foreground lg:col-span-4 lg:justify-end">
              <span className="rounded-full border border-fd-border bg-fd-card px-3 py-1.5 font-mono shadow-xs">
                {posts.length} published stories
              </span>
            </div>
          </div>
        </div>
      </div>

      <BlogIndexClient posts={posts} />
    </main>
  );
}
