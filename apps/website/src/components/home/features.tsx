import { Globe, Lock, Package, Puzzle, Shield, Zap } from 'lucide-react';
import { RequestLifecycle } from '@/components/home/request-lifecycle';

const features = [
  {
    icon: Shield,
    title: 'Typed request flow',
    stage: 'Context',
    description: (
      <>
        Context, routes, middleware, and errors share TypeScript contracts without loosening to{' '}
        <code className="rounded border border-[var(--ds-line)] bg-[var(--ds-code)] px-1 py-0.5 font-mono text-[0.75rem] text-[var(--ds-fg)]">
          any
        </code>
        .
      </>
    ),
    accentVar: '--ds-fn',
    textVar: '--ds-fn-text',
    washVar: '--ds-fn-wash',
    emphasis: true,
  },
  {
    icon: Lock,
    title: 'Security as composition',
    stage: 'Middleware',
    description:
      'Add CORS, headers, CSRF protection, rate limits, auth, and tenancy isolation as explicit choices.',
    accentVar: '--ds-err',
    textVar: '--ds-err-text',
    washVar: '--ds-err-wash',
    emphasis: true,
  },
  {
    icon: Zap,
    title: 'Compiled segment-trie routing',
    stage: 'Compiled IR',
    description:
      'Route matching scales with URL segments rather than route count, verified by 12 boot-time IR invariants.',
    accentVar: '--ds-warn',
    textVar: '--ds-warn-text',
    washVar: '--ds-warn-wash',
    emphasis: true,
  },
  {
    icon: Puzzle,
    title: 'Zero-reflect-metadata Class/DI',
    stage: 'Handler',
    description:
      'Modules, controllers, request scopes, guards, and boot-enforced visibility stay an opt-in path.',
    accentVar: '--ds-ok',
    textVar: '--ds-ok-text',
    washVar: '--ds-ok-wash',
    emphasis: false,
  },
  {
    icon: Globe,
    title: 'Web-standard adapters',
    stage: 'Adapter',
    description:
      'Write against Request, Response, streams, and AbortSignal; adapters carry runtime-specific details.',
    accentVar: '--ds-info',
    textVar: '--ds-info-text',
    washVar: '--ds-info-wash',
    emphasis: false,
  },
  {
    icon: Package,
    title: 'Small core, 51 packages',
    stage: 'Application',
    description:
      'Start with the functional core, then opt into auth, tenancy, config, OpenAPI, streaming, or AX tooling.',
    accentVar: '--ds-cls',
    textVar: '--ds-cls-text',
    washVar: '--ds-cls-wash',
    emphasis: false,
  },
] as const;

export function Features() {
  return (
    <section aria-labelledby="framework-capabilities" className="relative bg-surface-band-soft py-16 md:py-24">
      <div className="container mx-auto px-4">
        <div className="mx-auto mb-10 max-w-4xl rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] px-4 py-6 sm:px-6">
          <p className="mb-4 text-center text-xs font-semibold uppercase tracking-[0.1em] text-[var(--ds-fg-muted)]">
            How a request travels through NextRush
          </p>
          <RequestLifecycle />
        </div>

        <div className="mx-auto mb-10 max-w-2xl text-center md:mb-12">
          <h2
            id="framework-capabilities"
            className="section-accent mb-3 text-3xl font-bold tracking-tight text-[var(--ds-fg)] md:text-4xl"
          >
            An explicit stack, not a magic box
          </h2>
          <p className="text-base font-medium text-[var(--ds-fg-secondary)] md:text-lg">
            Each capability maps to one stage of the request path. Keep it understandable and add only where it solves a
            real application need.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {features.map((feature) => {
            const Icon = feature.icon;
            return (
              <div
                key={feature.title}
                className="group rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-6 transition-shadow hover:shadow-home"
              >
                <div className="mb-4 flex items-start justify-between gap-3">
                  <div
                    className={`inline-flex items-center justify-center rounded-lg ${
                      feature.emphasis ? 'size-10' : 'size-9'
                    }`}
                    style={{
                      backgroundColor: `var(${feature.washVar})`,
                      border: `1px solid color-mix(in srgb, var(${feature.accentVar}) 26%, transparent)`,
                    }}
                  >
                    <Icon
                      className={feature.emphasis ? 'size-5' : 'size-4'}
                      style={{ color: `var(${feature.textVar})` }}
                      aria-hidden="true"
                    />
                  </div>
                  <span className="rounded-md border border-[var(--ds-line)] bg-[var(--ds-page)] px-2 py-1 font-mono text-[0.65rem] font-medium uppercase tracking-wider text-[var(--ds-fg-muted)]">
                    {feature.stage}
                  </span>
                </div>
                <h3 className="mb-2 text-lg font-semibold tracking-tight text-[var(--ds-fg)]">
                  {feature.title}
                </h3>
                <p className="text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                  {feature.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
