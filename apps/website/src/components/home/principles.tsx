import { ArrowRight, Boxes, Eye, Gauge, Layers } from 'lucide-react';
import Link from 'next/link';

const principles = [
  {
    icon: Eye,
    title: 'Explicit',
    description: 'Every behavior is declared in your code—no magic hooks, no hidden middleware.',
    snippet: ['router.get("/users/:id", (ctx) =>', '  ctx.json({ id: ctx.params.id }));'],
    keyword: 'No surprises',
    colorVar: '--brand-link',
  },
  {
    icon: Layers,
    title: 'Composable',
    description: 'Start with a small core. Add routers, middleware, and modules only when you need them.',
    snippet: ['import { cors } from "@nextrush/cors";', 'app.use(cors());'],
    keyword: 'Opt-in surface',
    colorVar: '--learning-middleware',
  },
  {
    icon: Gauge,
    title: 'Predictable',
    description: 'Trace any request from adapter to response without guessing framework behavior.',
    snippet: ['app.use(async (ctx, next) => {', '  await next();', '});'],
    keyword: 'Reasonable paths',
    colorVar: '--learning-context',
  },
  {
    icon: Boxes,
    title: 'Portable',
    description: 'One application model across Node.js, Bun, Deno, and Edge—adapters own the rest.',
    snippet: ['import { listen } from "@nextrush/adapter-bun";', 'await listen(app, 8080);'],
    keyword: 'No runtime lock-in',
    colorVar: '--status-success',
  },
] as const;

export function Principles() {
  return (

    <section aria-labelledby="framework-principles" className="relative bg-transparent py-16 md:py-20">
      <div className="container mx-auto px-4">
        <div className="mx-auto mb-10 max-w-2xl text-center md:mb-12">
          <h2 id="framework-principles" className="section-accent mb-3 text-3xl font-bold tracking-tight md:text-4xl">
            Built around four principles
          </h2>
          <p className="text-base font-medium text-fd-foreground/70 md:text-lg">
            Every decision optimizes for clarity, composability, and long-term maintainability.
          </p>
        </div>
        <div className="mx-auto grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
          {principles.map((principle) => {
            const Icon = principle.icon;
            const color = `var(${principle.colorVar})`;
            return (
              <div
                key={principle.title}
                className="home-card flex flex-col rounded-xl p-6 text-left transition-shadow hover:shadow-home"
              >
                <div
                  className="mb-4 inline-flex size-9 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${color} 17%, transparent)`,
                    border: `1px solid color-mix(in srgb, ${color} 26%, transparent)`,
                  }}
                >
                  <Icon className="size-5" style={{ color }} aria-hidden="true" />
                </div>
                <h3 className="mb-2 text-lg font-semibold tracking-tight">{principle.title}</h3>
                <p className="mb-4 flex-1 text-sm leading-relaxed text-fd-muted-foreground">
                  {principle.description}
                </p>
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabindex=0 keeps the scrollable snippet keyboard-operable (WCAG 2.1.1) */}
                <pre
                  tabIndex={0}
                  className="mb-4 overflow-x-auto rounded-lg border border-[var(--code-border)] bg-[var(--code-bg)] px-3 py-2.5 font-mono text-[0.7rem] leading-relaxed text-[var(--code-variable)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
                >
                  <code>
                    {principle.snippet.map((line) => (
                      <span key={line} className="block">
                        {line}
                      </span>
                    ))}
                  </code>
                </pre>
                <span
                  className="inline-flex w-fit rounded-full px-2 py-0.5 text-[11px] font-medium tracking-wide"
                  style={{
                    color,
                    backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)`,
                  }}
                >
                  {principle.keyword}
                </span>
              </div>
            );
          })}
        </div>
        <div className="mt-8 text-center">
          <Link
            href="/docs/architecture/design-principles"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--brand-link)] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-page"
          >
            Read the design principles
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
