import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';

interface PrimaryCTAProps {

  href: string;

  children: ReactNode;

  label?: ReactNode;

  hint?: ReactNode;

  external?: boolean;
}

export function PrimaryCTA({ href, children, label, hint, external }: PrimaryCTAProps) {
  return (
    <div className="primary-cta not-prose my-8 flex flex-col items-center gap-2 text-center">
      {label ? (
        <p className="text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[var(--text-subtle)]">
          {label}
        </p>
      ) : null}
      <a
        href={href}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        className="primary-cta__button group inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-base font-semibold shadow-lg shadow-[color-mix(in_srgb,var(--brand-solid)_30%,transparent)] transition-all hover:shadow-xl hover:shadow-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)]"
      >
        <span>{children}</span>
        <ArrowRight
          className="size-5 shrink-0 transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </a>
      {hint ? (
        <p className="text-sm text-[var(--text-secondary)]">{hint}</p>
      ) : null}
    </div>
  );
}
