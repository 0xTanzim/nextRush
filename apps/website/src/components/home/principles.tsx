import { ArrowRight, Boxes, Eye, Gauge, Layers } from 'lucide-react';
import Link from 'next/link';

const KEYWORDS = new Set(['import', 'from', 'await', 'async', 'const', 'return']);
const TOKEN_RE =
  /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b[A-Za-z_$][\w$]*\b|\b\d+\b|[{}()[\];,.:=><]+|\s+)/g;

function highlightSnippet(line: string) {
  const parts: Array<{ text: string; color: string }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((match = TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: line.slice(lastIndex, match.index), color: 'var(--ds-fg)' });
    }
    const token = match[0];
    let color = 'var(--ds-fg)';
    if (/^\s+$/.test(token)) color = 'var(--ds-fg)';
    else if (/^["']/.test(token)) color = 'var(--ds-syn-str)';
    else if (/^\d+$/.test(token)) color = 'var(--ds-syn-num)';
    else if (/^[A-Za-z_$]/.test(token)) {
      const rest = line.slice(match.index + token.length);
      if (KEYWORDS.has(token)) color = 'var(--ds-syn-kw)';
      else if (/^\s*\(/.test(rest)) color = 'var(--ds-syn-fn)';
      else color = 'var(--ds-syn-prop)';
    } else {
      color = 'var(--ds-syn-op)';
    }
    parts.push({ text: token, color });
    lastIndex = match.index + token.length;
  }
  if (lastIndex < line.length) {
    parts.push({ text: line.slice(lastIndex), color: 'var(--ds-fg)' });
  }
  return parts;
}

const principles = [
  {
    icon: Eye,
    title: 'Explicit',
    description: 'Every route and hook is declared in your code, with zero hidden middleware.',
    snippet: ['router.get("/users/:id", (ctx) =>', '  ctx.json({ id: ctx.params.id }));'],
    keyword: 'No hidden hooks',
    colorVar: '--ds-fn',
    textVar: '--ds-fn-text',
    washVar: '--ds-fn-wash',
  },
  {
    icon: Layers,
    title: 'Composable',
    description: 'Start with a small core. Add routers and middleware only when you need them.',
    snippet: ['import { cors } from "@nextrush/cors";', 'app.use(cors());'],
    keyword: 'Opt-in packages',
    colorVar: '--ds-cls',
    textVar: '--ds-cls-text',
    washVar: '--ds-cls-wash',
  },
  {
    icon: Gauge,
    title: 'Predictable',
    description: 'Trace any request from adapter to response in the order you registered it.',
    snippet: ['app.use(async (ctx, next) => {', '  await next();', '});'],
    keyword: 'Ordered pipeline',
    colorVar: '--ds-info',
    textVar: '--ds-info-text',
    washVar: '--ds-info-wash',
  },
  {
    icon: Boxes,
    title: 'Portable',
    description: 'One app model across Bun, Node.js 24+, Edge, Lambda, and Deno. Adapters handle the rest.',
    snippet: ['import { listen } from "@nextrush/adapter-bun";', 'await listen(app, 8080);'],
    keyword: 'Five runtimes',
    colorVar: '--ds-ok',
    textVar: '--ds-ok-text',
    washVar: '--ds-ok-wash',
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
            One small core, explicit middleware, and adapters for five runtimes.
          </p>
        </div>
        <div className="mx-auto grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
          {principles.map((principle) => {
            const Icon = principle.icon;
            const color = `var(${principle.colorVar})`;
            const textColor = `var(${principle.textVar})`;
            const wash = `var(${principle.washVar})`;
            return (
              <div
                key={principle.title}
                className="flex flex-col rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-6 text-left transition-shadow hover:shadow-home"
              >
                <div
                  className="mb-4 inline-flex size-9 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor: wash,
                    border: `1px solid color-mix(in srgb, ${color} 26%, transparent)`,
                  }}
                >
                  <Icon className="size-5" style={{ color: textColor }} aria-hidden="true" />
                </div>
                <h3 className="mb-2 text-lg font-semibold tracking-tight text-[var(--ds-fg)]">{principle.title}</h3>
                <p className="mb-4 flex-1 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                  {principle.description}
                </p>
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabindex=0 keeps the scrollable snippet keyboard-operable (WCAG 2.1.1) */}
                <pre
                  tabIndex={0}
                  className="mb-4 overflow-x-auto rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] px-3 py-2.5 font-mono text-[0.75rem] leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
                >
                  <code>
                    {principle.snippet.map((line) => (
                      <span key={line} className="block whitespace-pre">
                        {highlightSnippet(line).map((tok, idx) => (
                          <span key={idx} style={{ color: tok.color }}>
                            {tok.text}
                          </span>
                        ))}
                      </span>
                    ))}
                  </code>
                </pre>
                <span
                  className="inline-flex w-fit rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide"
                  style={{
                    color: textColor,
                    backgroundColor: wash,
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
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--ds-link)] underline-offset-4 hover:text-[var(--ds-link-hover)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-page"
          >
            Read the design principles
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
