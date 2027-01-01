import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import {
  DOCS_CONCEPTS_CONTEXT,
  DOCS_CONCEPTS_MIDDLEWARE,
  DOCS_CONCEPTS_ROUTING,
} from '@/lib/docs-links';

const stages = [
  { name: 'Adapter', href: '/docs/reference/platforms' },
  { name: 'Context', href: DOCS_CONCEPTS_CONTEXT },
  { name: 'Middleware', href: DOCS_CONCEPTS_MIDDLEWARE },
  { name: 'Compiled IR', href: '/docs/architecture' },
  { name: 'Handler', href: DOCS_CONCEPTS_ROUTING },
  { name: 'Response', href: '/docs/concepts/request-lifecycle' },
] as const;

export function RequestLifecycle() {
  return (
    <div
      role="group"
      aria-label="Request lifecycle: Adapter, Context, Middleware, Compiled IR, Handler, Response — each stage links to its documentation"
      className="group mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-2 sm:gap-3"
    >
      {stages.map((stage, index) => (
        <div key={stage.name} className="flex items-center gap-2 sm:gap-3">
          <Link
            href={stage.href}
            className="ds-focus rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-3.5 py-2 font-mono text-sm font-medium text-[var(--ds-fg)] transition-colors hover:border-[var(--ds-line-strong)]"
          >
            {stage.name}
          </Link>
          {index < stages.length - 1 && (
            <ArrowRight
              className="lifecycle-arrow size-4 text-[var(--ds-fg-muted)] transition-transform duration-300 group-hover:translate-x-1"
              style={{ transitionDelay: `${index * 80}ms` }}
              aria-hidden="true"
            />
          )}
        </div>
      ))}
    </div>
  );
}
