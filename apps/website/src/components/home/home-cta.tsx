import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { DOCS_GETTING_STARTED } from '@/lib/docs-links';

export function HomeCta() {
  return (
    <section aria-labelledby="home-cta" className="relative bg-transparent pb-16 pt-4 md:pb-20">
      <div className="container mx-auto px-4">
        <div className="home-card mx-auto max-w-4xl rounded-2xl px-6 py-10 text-center md:px-10 md:py-12">
          <h2 id="home-cta" className="section-accent mb-3 text-2xl font-bold tracking-tight md:text-3xl">
            Understand the model. Build with confidence.
          </h2>
          <p className="mx-auto mb-7 max-w-xl text-base text-fd-muted-foreground">
            Read the architecture, scaffold your first application, and see how NextRush handles a request from adapter
            to response.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href={DOCS_GETTING_STARTED}
              className="btn-primary inline-flex min-h-11 items-center justify-center gap-2 px-6 text-base"
            >
              Get started
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <Link
              href="/docs/architecture"
              className="btn-outline inline-flex min-h-11 items-center justify-center gap-2 px-6 text-base"
            >
              Explore the architecture
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
