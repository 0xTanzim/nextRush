'use client';

import { useMemo, useState } from 'react';
import { ArrowRight, BookOpen, Search, X } from 'lucide-react';
import Link from 'next/link';
import { ScrollReveal } from '@/components/visuals/studio-primitives';
import {
  BlogAuthorByline,
  BlogCoverArt,
  primaryCategoryLabel,
  resolveCoverVariant,
} from './blog-cover-art';

export interface BlogPostSummary {
  readonly slug: string;
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly date: string;
  readonly formattedDate: string;
  readonly author: string;
  readonly tags: readonly string[];
  readonly readingMinutes: number;
}

export interface BlogIndexClientProps {
  readonly posts: readonly BlogPostSummary[];
}

const CURATED_TOPICS = ['All', 'Release', 'Compiler', 'Architecture', 'Security', 'Performance'] as const;
type CuratedTopic = (typeof CURATED_TOPICS)[number];

const CARD_SURFACE =
  'rounded-2xl border border-fd-border/85 bg-fd-card shadow-[0_2px_12px_-3px_color-mix(in_srgb,var(--color-fd-foreground)_8%,transparent),0_1px_3px_color-mix(in_srgb,var(--color-fd-foreground)_5%,transparent)] transition-all duration-300 ease-out hover:-translate-y-1 hover:border-fd-primary/45 hover:shadow-[0_20px_40px_-16px_color-mix(in_srgb,var(--color-fd-foreground)_18%,transparent)]';

export function BlogIndexClient({ posts }: BlogIndexClientProps) {
  const [topic, setTopic] = useState<CuratedTopic>('All');
  const [query, setQuery] = useState('');

  const queryTokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const isFiltering = topic !== 'All' || queryTokens.length > 0;

  const filtered = useMemo(() => {
    return posts.filter((post) => {
      const category = primaryCategoryLabel(post.tags, post.slug);
      if (topic !== 'All' && category !== topic) return false;
      if (queryTokens.length === 0) return true;
      const haystack = `${post.title} ${post.description} ${post.tags.join(' ')}`.toLowerCase();
      return queryTokens.every((token) => haystack.includes(token));
    });
  }, [posts, topic, queryTokens]);

  const featured = !isFiltering ? filtered[0] : undefined;
  const gridPosts = featured ? filtered.slice(1) : filtered;

  return (
    <div className="mx-auto w-full max-w-[1600px] px-5 py-10 sm:px-8 lg:px-10 md:py-14">
      {/* 12-Column Featured Flagship Story */}
      {featured ? (
        <ScrollReveal index={0} className="mb-14">
          <section aria-label="Featured story">
            <Link
              href={featured.url}
              className={`group grid grid-cols-1 overflow-hidden lg:grid-cols-12 ${CARD_SURFACE}`}
            >
              <div className="lg:col-span-7">
                <BlogCoverArt variant={resolveCoverVariant(featured.tags, featured.slug)} compact flush />
              </div>

              <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-5 lg:p-10">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fd-primary">
                    <span>{primaryCategoryLabel(featured.tags, featured.slug)}</span>
                    <span className="text-fd-muted-foreground" aria-hidden>
                      ·
                    </span>
                    <span className="text-fd-muted-foreground">Featured Story</span>
                  </div>

                  <h2 className="mt-3.5 text-balance text-2xl font-bold leading-[1.2] tracking-tight text-fd-foreground transition-colors group-hover:text-fd-primary sm:text-3xl">
                    {featured.title}
                  </h2>

                  <p className="mt-4 text-pretty text-base leading-relaxed text-fd-muted-foreground">
                    {featured.description}
                  </p>
                </div>

                <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-fd-border/75 pt-5">
                  <BlogAuthorByline
                    author={featured.author}
                    date={featured.date}
                    formattedDate={featured.formattedDate}
                    readingMinutes={featured.readingMinutes}
                    compact
                  />
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-fd-primary">
                    Read story
                    <ArrowRight className="size-4 transition-transform duration-300 group-hover:translate-x-1" aria-hidden />
                  </span>
                </div>
              </div>
            </Link>
          </section>
        </ScrollReveal>
      ) : null}

      {/* 12-Column Filter & Search Bar */}
      <div className="mb-10 grid scroll-mt-24 grid-cols-12 items-center gap-4 border-b border-fd-border pb-5">
        <div
          className="col-span-12 flex flex-wrap items-center gap-1.5 lg:col-span-8"
          role="tablist"
          aria-label="Blog topics"
        >
          {CURATED_TOPICS.map((item) => {
            const active = topic === item;
            return (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTopic(item)}
                className={`cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-medium transition-all duration-200 ${
                  active
                    ? 'bg-fd-foreground text-fd-background shadow-sm'
                    : 'text-fd-muted-foreground hover:bg-fd-muted/70 hover:text-fd-foreground'
                }`}
              >
                {item}
              </button>
            );
          })}
        </div>

        <div className="relative col-span-12 lg:col-span-4">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-fd-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stories..."
            aria-label="Search blog stories"
            className="w-full rounded-full border border-fd-border bg-fd-card py-2 pr-9 pl-10 text-sm text-fd-foreground shadow-xs placeholder:text-fd-muted-foreground focus:border-fd-primary focus:outline-none"
          />
          {query.length > 0 ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-3 -translate-y-1/2 cursor-pointer text-fd-muted-foreground hover:text-fd-foreground"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      {/* 12-Column Magazine Card Grid (3-up on xl, 2-up on md, 1-up on mobile) */}
      {gridPosts.length === 0 && !featured ? (
        <div className="rounded-2xl border border-dashed border-fd-border bg-fd-card/50 px-6 py-20 text-center">
          <BookOpen className="mx-auto mb-3 size-9 text-fd-muted-foreground opacity-75" aria-hidden />
          <p className="text-base font-semibold text-fd-foreground">No matching stories found.</p>
          <p className="mt-1.5 text-sm text-fd-muted-foreground">
            Try another keyword or switch back to All topics.
          </p>
          <button
            type="button"
            onClick={() => {
              setTopic('All');
              setQuery('');
            }}
            className="mt-5 cursor-pointer rounded-full border border-fd-border bg-fd-background px-4 py-1.5 text-xs font-medium text-fd-foreground transition-colors hover:border-fd-primary"
          >
            Show all stories
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-12 gap-6 lg:gap-8">
          {gridPosts.map((post, idx) => (
            <ScrollReveal
              key={post.slug}
              index={idx + 1}
              className="col-span-12 flex md:col-span-6 xl:col-span-4"
            >
              <Link
                href={post.url}
                className={`group flex w-full flex-col justify-between overflow-hidden ${CARD_SURFACE}`}
              >
                <div>
                  <BlogCoverArt variant={resolveCoverVariant(post.tags, post.slug)} compact flush />
                  <div className="p-6 pb-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-fd-primary">
                      {primaryCategoryLabel(post.tags, post.slug)}
                    </p>
                    <h3 className="mt-2 text-balance text-xl font-bold leading-snug tracking-tight text-fd-foreground transition-colors group-hover:text-fd-primary">
                      {post.title}
                    </h3>
                    <p className="mt-2.5 line-clamp-3 text-sm leading-relaxed text-fd-muted-foreground">
                      {post.description}
                    </p>
                  </div>
                </div>

                <div className="mx-6 mb-5 flex items-center justify-between gap-3 border-t border-fd-border/70 pt-4">
                  <BlogAuthorByline
                    author={post.author}
                    date={post.date}
                    formattedDate={post.formattedDate}
                    readingMinutes={post.readingMinutes}
                    compact
                  />
                  <ArrowRight
                    className="size-4 shrink-0 text-fd-muted-foreground transition-transform duration-300 group-hover:translate-x-1 group-hover:text-fd-primary"
                    aria-hidden
                  />
                </div>
              </Link>
            </ScrollReveal>
          ))}
        </div>
      )}
    </div>
  );
}
