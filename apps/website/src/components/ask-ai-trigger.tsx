'use client';

import { askAi, type AskAiResult } from '@/lib/ask-ai-search';
import { Loader2, Search, Sparkles } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

export function AskAiTrigger() {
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
    <Popover>
      <PopoverTrigger
        title="Ask AI — real search over NextRush docs content, no fabricated answers"
        aria-label="Ask AI"
        className="inline-flex size-9 items-center justify-center rounded-md p-0 text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground cursor-pointer"
      >
        <Sparkles className="size-4" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] p-3">
        <p className="mb-3 text-xs text-fd-muted-foreground">
          Searches real NextRush docs content and returns the most relevant page excerpts. This
          is retrieval, not a generated chat answer — no LLM provider is configured for this
          deployment.
        </p>

        <form onSubmit={runSearch} className="flex items-center gap-2">
          <input
            ref={(el) => el?.focus()}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="How do I add authentication?"
            className="flex-1 rounded-md border border-fd-border bg-fd-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-fd-primary"
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="inline-flex items-center gap-1.5 rounded-md bg-fd-primary px-3 py-2 text-sm font-medium text-fd-primary-foreground disabled:opacity-50"
          >
            {loading ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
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
                    'hover:border-fd-primary hover:bg-fd-accent'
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
