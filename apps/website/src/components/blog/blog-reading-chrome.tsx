'use client';

import { useEffect, useState } from 'react';
import { Check, FileCode2, Link2, ListTree, Share2 } from 'lucide-react';

export interface TocHeading {
  readonly url: string;
  readonly title: string;
  readonly depth: number;
}

export function BlogReadingProgress() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const update = () => {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      if (docHeight <= 0) {
        setProgress(0);
        return;
      }
      setProgress(Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)));
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed top-0 right-0 left-0 z-50 h-0.5 bg-transparent"
    >
      <div
        className="h-full bg-fd-primary transition-[width] duration-75"
        style={{ width: `${String(progress)}%` }}
      />
    </div>
  );
}

export function BlogArticleActions({
  title,
  canonicalUrl,
  markdownUrl,
}: {
  readonly title: string;
  readonly canonicalUrl: string;
  readonly markdownUrl: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(canonicalUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const shareXUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(title)}&url=${encodeURIComponent(canonicalUrl)}`;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-fd-border bg-fd-card px-2.5 py-1.5 text-xs font-medium text-fd-muted-foreground transition-colors hover:border-fd-primary/50 hover:text-fd-foreground"
      >
        {copied ? (
          <>
            <Check className="size-3.5 text-fd-primary" aria-hidden />
            Copied link
          </>
        ) : (
          <>
            <Link2 className="size-3.5" aria-hidden />
            Copy link
          </>
        )}
      </button>

      <a
        href={shareXUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-lg border border-fd-border bg-fd-card px-2.5 py-1.5 text-xs font-medium text-fd-muted-foreground transition-colors hover:border-fd-primary/50 hover:text-fd-foreground"
      >
        <Share2 className="size-3.5" aria-hidden />
        Share on X
      </a>

      <a
        href={markdownUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-lg border border-fd-border bg-fd-card px-2.5 py-1.5 font-mono text-xs text-fd-muted-foreground transition-colors hover:border-fd-primary/50 hover:text-fd-foreground"
      >
        <FileCode2 className="size-3.5" aria-hidden />
        .md
      </a>
    </div>
  );
}

export function BlogToc({ items }: { readonly items: readonly TocHeading[] }) {
  const [activeId, setActiveId] = useState<string>(items[0]?.url.slice(1) ?? '');

  useEffect(() => {
    const ids = items.map((item) => item.url.replace(/^#/, '')).filter(Boolean);
    if (ids.length === 0) return;

    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: '-80px 0px -65% 0px', threshold: 0.1 }
    );

    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [items]);

  if (items.length === 0) return null;

  return (
    <aside aria-label="On this page">
      <div className="sticky top-24 rounded-2xl border border-fd-border/80 bg-fd-card/90 p-5 shadow-[0_2px_12px_-4px_color-mix(in_srgb,var(--color-fd-foreground)_8%,transparent)]">
        <div className="mb-3.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fd-muted-foreground">
          <ListTree className="size-3.5 text-fd-primary" aria-hidden />
          On this page
        </div>
        <nav className="flex flex-col space-y-1 border-l border-fd-border text-xs">
          {items.map((item) => {
            const id = item.url.replace(/^#/, '');
            const isActive = id === activeId;
            return (
              <a
                key={item.url}
                href={item.url}
                className={`-ml-px block border-l-2 py-1 leading-snug transition-colors ${
                  item.depth === 3 ? 'pl-5 text-[11px]' : 'pl-3 font-medium'
                } ${
                  isActive
                    ? 'border-fd-primary text-fd-primary'
                    : 'border-transparent text-fd-muted-foreground hover:text-fd-foreground'
                }`}
              >
                {item.title}
              </a>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}
