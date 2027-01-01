import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BlogAuthorByline,
  BlogCoverArt,
  primaryCategoryLabel,
  resolveCoverVariant,
} from '@/components/blog/blog-cover-art';
import {
  BlogArticleActions,
  BlogReadingProgress,
  BlogToc,
  type TocHeading,
} from '@/components/blog/blog-reading-chrome';
import { appConfig, toAbsoluteUrl } from '@/config/appConfig';
import { blogSource } from '@/lib/source';
import { getMDXComponents } from '@/mdx-components';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

function formatDate(date: string): string {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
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

export default async function BlogPostPage(props: PageProps<'/blog/[slug]'>) {
  const params = await props.params;
  const page = blogSource.getPage([params.slug]);
  if (!page) notFound();

  const slug = page.slugs[0] ?? params.slug;
  const loaded = await page.data.load();
  const structured = await page.data.structuredData();
  const MDX = loaded.body;
  const toc: TocHeading[] = (structured.headings ?? []).map((heading) => ({
    url: `#${heading.id}`,
    title: heading.content,
    depth: 2,
  }));

  const readingMinutes = estimateReadingMinutes(slug);
  const formattedDate = formatDate(page.data.date);
  const category = primaryCategoryLabel(page.data.tags, slug);
  const coverVariant = resolveCoverVariant(page.data.tags, slug);
  const canonicalUrl = toAbsoluteUrl(`/blog/${slug}`);
  const markdownUrl = `/api/blog/${slug}.md`;
  const ogImageUrl = toAbsoluteUrl(appConfig.og.defaultImage);

  const relatedPosts = blogSource
    .getPages()
    .filter((candidate) => candidate.slugs[0] !== slug)
    .sort((a, b) => new Date(b.data.date).getTime() - new Date(a.data.date).getTime())
    .slice(0, 3);

  const blogPosting = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: page.data.title,
    description: page.data.description,
    image: ogImageUrl,
    datePublished: page.data.date,
    dateModified: page.data.date,
    inLanguage: 'en',
    url: canonicalUrl,
    mainEntityOfPage: canonicalUrl,
    author: {
      '@type': 'Organization',
      name: page.data.author,
      url: appConfig.organization.url,
    },
    publisher: {
      '@type': 'Organization',
      '@id': `${appConfig.siteUrl}/#organization`,
      name: appConfig.organization.name,
      logo: { '@type': 'ImageObject', url: appConfig.organization.logo },
    },
    ...(page.data.tags.length > 0 ? { keywords: page.data.tags.join(', ') } : {}),
  };

  return (
    <div className="flex w-full min-w-0 flex-1 flex-col items-stretch bg-fd-background">
      <BlogReadingProgress />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(blogPosting) }}
      />

      {/* Full 12-Column Editorial Split Masthead (7 + 5, zero wasted columns) */}
      <header className="border-b border-fd-border/75 bg-gradient-to-b from-[color-mix(in_srgb,var(--color-fd-primary)_5%,var(--color-fd-background))] to-fd-background">
        <div className="mx-auto w-full max-w-[1600px] px-5 pt-8 pb-10 sm:px-8 lg:px-10 md:pt-12 md:pb-12">
          <div className="grid grid-cols-12 items-center gap-8 lg:gap-10">
            <div className="col-span-12 lg:col-span-7">
              <div className="mb-5 flex items-center gap-3 text-xs font-medium">
                <Link
                  href="/blog"
                  className="inline-flex items-center gap-1.5 text-fd-muted-foreground transition-colors hover:text-fd-foreground"
                >
                  <ArrowLeft className="size-3.5" aria-hidden />
                  Blog
                </Link>
                <span className="text-fd-border" aria-hidden>
                  /
                </span>
                <span className="rounded-full border border-fd-primary/30 bg-fd-primary/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-fd-primary">
                  {category}
                </span>
              </div>

              <h1 className="text-balance text-3xl font-bold tracking-tight text-fd-foreground sm:text-4xl lg:text-[2.65rem] lg:leading-[1.12]">
                {page.data.title}
              </h1>

              <p className="mt-4 text-pretty text-base leading-relaxed text-fd-muted-foreground sm:text-lg sm:leading-relaxed">
                {page.data.description}
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-between gap-4 border-t border-fd-border/75 pt-5">
                <BlogAuthorByline
                  author={page.data.author}
                  date={page.data.date}
                  formattedDate={formattedDate}
                  readingMinutes={readingMinutes}
                />
                <BlogArticleActions
                  title={page.data.title}
                  canonicalUrl={canonicalUrl}
                  markdownUrl={markdownUrl}
                />
              </div>
            </div>

            <div className="col-span-12 lg:col-span-5">
              <div className="overflow-hidden rounded-2xl shadow-[0_18px_42px_-16px_color-mix(in_srgb,var(--color-fd-foreground)_24%,transparent)]">
                <BlogCoverArt variant={coverVariant} compact />
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Full 12-Column Reading Canvas (9-col elevated reading surface + 3-col sticky TOC rail) */}
      <main className="mx-auto w-full max-w-[1600px] px-5 pt-10 pb-20 sm:px-8 lg:px-10 md:pt-12 md:pb-24">
        <div className="grid grid-cols-12 gap-8 lg:gap-10">
          <div className="col-span-12 min-w-0 rounded-2xl border border-fd-border/80 bg-fd-card p-6 shadow-[0_2px_16px_-4px_color-mix(in_srgb,var(--color-fd-foreground)_7%,transparent)] sm:p-9 lg:col-span-8 lg:p-11 xl:col-span-9 xl:p-12">
            <article className="blog-editorial prose dark:prose-invert max-w-none min-w-0 prose-headings:scroll-mt-24 prose-strong:font-semibold prose-strong:text-fd-foreground prose-a:font-medium prose-a:text-fd-primary prose-a:underline prose-a:decoration-fd-primary/35 prose-a:underline-offset-4 hover:prose-a:decoration-fd-primary prose-code:before:content-none prose-code:after:content-none prose-pre:my-7 prose-pre:rounded-2xl prose-pre:border prose-pre:border-[var(--code-border)] prose-pre:bg-[var(--code-bg)] prose-pre:shadow-sm">
              <MDX components={getMDXComponents()} />
            </article>
          </div>

          <div className="hidden lg:col-span-4 lg:block xl:col-span-3">
            <BlogToc items={toc} />
          </div>
        </div>

        {/* 12-Column Continue Reading Elevated Cards */}
        {relatedPosts.length > 0 ? (
          <section className="mt-20 border-t border-fd-border pt-14">
            <div className="mb-8 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-fd-primary">
                  NextRush Engineering
                </p>
                <h2 className="mt-1 text-2xl font-bold tracking-tight text-fd-foreground">
                  Continue reading
                </h2>
              </div>
              <Link
                href="/blog"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-fd-primary underline-offset-4 hover:underline"
              >
                All stories
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
            <div className="grid grid-cols-12 gap-6 lg:gap-8">
              {relatedPosts.map((post) => {
                const relSlug = post.slugs[0] ?? '';
                return (
                  <Link
                    key={relSlug}
                    href={`/blog/${relSlug}`}
                    className="group col-span-12 flex flex-col justify-between overflow-hidden rounded-2xl border border-fd-border/85 bg-fd-card shadow-[0_2px_12px_-3px_color-mix(in_srgb,var(--color-fd-foreground)_8%,transparent)] transition-all duration-300 ease-out hover:-translate-y-1 hover:border-fd-primary/45 hover:shadow-[0_20px_40px_-16px_color-mix(in_srgb,var(--color-fd-foreground)_18%,transparent)] md:col-span-6 xl:col-span-4"
                  >
                    <div>
                      <BlogCoverArt variant={resolveCoverVariant(post.data.tags, relSlug)} compact flush />
                      <div className="p-6">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-fd-primary">
                          {primaryCategoryLabel(post.data.tags, relSlug)}
                        </p>
                        <h3 className="mt-2 text-lg font-bold leading-snug text-fd-foreground transition-colors group-hover:text-fd-primary">
                          {post.data.title}
                        </h3>
                        <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-fd-muted-foreground">
                          {post.data.description}
                        </p>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}

export function generateStaticParams() {
  return blogSource.getPages().map((page) => ({
    slug: page.slugs[0],
  }));
}

export async function generateMetadata(props: PageProps<'/blog/[slug]'>): Promise<Metadata> {
  const params = await props.params;
  const page = blogSource.getPage([params.slug]);
  if (!page) notFound();

  const canonicalPath = `/blog/${page.slugs[0]}`;
  const ogImage = appConfig.og.defaultImage;

  return {
    title: `${page.data.title} — NextRush Blog`,
    description: page.data.description,
    alternates: {
      canonical: toAbsoluteUrl(canonicalPath),
    },
    openGraph: {
      type: 'article',
      url: toAbsoluteUrl(canonicalPath),
      title: `${page.data.title} — NextRush Blog`,
      description: page.data.description,
      publishedTime: page.data.date,
      authors: [page.data.author],
      siteName: appConfig.name,
      images: [
        {
          url: toAbsoluteUrl(ogImage),
          width: 1200,
          height: 630,
          alt: page.data.title,
          type: 'image/png',
        },
      ],
    },
  };
}
