import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import {
  DOCS_CONCEPTS_CONTEXT,
  DOCS_CONCEPTS_MIDDLEWARE,
  DOCS_CONCEPTS_ROUTING,
  DOCS_GETTING_STARTED,
} from '@/lib/docs-links';

const stages = [
  { name: 'Request', href: DOCS_GETTING_STARTED },
  { name: 'Context', href: DOCS_CONCEPTS_CONTEXT },
  { name: 'Middleware', href: DOCS_CONCEPTS_MIDDLEWARE },
  { name: 'Router', href: DOCS_CONCEPTS_ROUTING },
  { name: 'Handler', href: '/docs/concepts/request-lifecycle' },
  { name: 'Response', href: '/docs/concepts/request-lifecycle' },
] as const;

export function RequestLifecycle() {
  return (
    <div
      role="group"
      aria-label="Request lifecycle: Request, Context, Middleware, Router, Handler, Response — each stage links to its documentation"
      className="group mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-2 sm:gap-3"
    >
      {stages.map((stage, index) => (
        <div key={stage.name} className="flex items-center gap-2 sm:gap-3">
          <Link
            href={stage.href}
            className="rounded-lg border border-fd-border bg-fd-card px-4 py-2 font-mono text-sm font-medium text-fd-foreground transition-colors hover:border-[var(--brand-link)]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
          >
            {stage.name}
          </Link>
          {index < stages.length - 1 && (
            <ArrowRight
              className="lifecycle-arrow size-4 text-fd-muted-foreground transition-transform duration-300 group-hover:translate-x-1"
              style={{ transitionDelay: `${index * 80}ms` }}
              aria-hidden="true"
            />
          )}
        </div>
      ))}
    </div>
  );
}
