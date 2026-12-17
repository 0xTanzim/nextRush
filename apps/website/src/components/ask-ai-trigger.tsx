'use client';

import { askAi, type AskAiResult } from '@/lib/ask-ai-search';
import { useSearchContext } from 'fumadocs-ui/contexts/search';
import { Loader2, Search, Sparkles } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

export function AskAiTrigger({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { setOpenSearch } = useSearchContext();
  const basePath = useBasePath();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AskAiResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;

    setLoading(true);
    setError(null);
    try {
      const hits = await askAi(query, basePath);
      setResults(hits);
    } catch {
      setError('Could not load the docs index. Try again in a moment.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setOpenSearch(false);
        onOpenChange(next);
      }}
    >
      <PopoverTrigger
        aria-label="Ask AI"
        className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-page)] sm:px-2.5"
      >
        <Sparkles className="size-4 shrink-0" aria-hidden />
        <span className="hidden text-xs font-medium min-[340px]:inline">Ask</span>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Ask AI search" className="w-[22rem] p-3">
        <p className="mb-3 text-xs text-fd-muted-foreground">
          Searches real NextRush docs content and returns the most relevant page excerpts.
        </p>

        <form onSubmit={runSearch} className="flex items-center gap-2">
          <input
            ref={(el) => el?.focus()}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Ask a question about the docs"
            placeholder="How do I add authentication?"
            className="flex-1 rounded-md border border-fd-border bg-fd-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-fd-primary"
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            aria-label="Search docs"
            className="inline-flex items-center gap-1.5 rounded-md bg-fd-primary px-3 py-2 text-sm font-medium text-fd-primary-foreground disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Search className="size-4" aria-hidden />
            )}
          </button>
        </form>

        {error && <p className="mt-3 text-sm text-fd-destructive">{error}</p>}

        {results && results.length === 0 && !loading && (
          <p className="mt-3 text-sm text-fd-muted-foreground">No matching pages found.</p>
        )}

        {results && results.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2 max-h-96 overflow-y-auto">
            {results.map((result) => (
              <li key={result.url}>
                <a
                  href={`${basePath}${result.url}`}
                  className={cn(
                    'block rounded-lg border border-fd-border p-3 text-sm transition-colors',
                    'hover:border-fd-primary hover:bg-fd-accent',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-page)]'
                  )}
                >
                  <div className="font-medium text-fd-foreground">{result.title}</div>
                  <p className="mt-1 text-xs text-fd-muted-foreground">{result.excerpt}</p>
                </a>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function useBasePath(): string {
  const pathname = usePathname();
  const docsIndex = pathname.indexOf('/docs');
  return docsIndex > 0 ? pathname.slice(0, docsIndex) : '';
}
