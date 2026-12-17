'use client';

import { Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useSyncExternalStore } from 'react';

const DISMISS_KEY = 'nextrush-skills-promo-dismissed';

const DISMISS_EVENT = 'nextrush-skills-promo-dismiss-changed';

function subscribe(onChange: () => void) {
  window.addEventListener(DISMISS_EVENT, onChange);
  return () => window.removeEventListener(DISMISS_EVENT, onChange);
}

function useIsDismissed(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(DISMISS_KEY) === 'true',
    () => false
  );
}

export function SkillsSidebarPromo() {
  const dismissed = useIsDismissed();

  if (dismissed) return null;

  return (
    <div className="relative mb-3 rounded-xl border border-[color-mix(in_srgb,var(--color-fd-border)_90%,transparent)] bg-[color-mix(in_srgb,var(--color-fd-muted)_45%,var(--color-fd-card))] p-3 pe-8 shadow-[inset_0_1px_0_0_hsla(220,20%,100%,0.04)]">
      <button
        type="button"
        onClick={() => {
          localStorage.setItem(DISMISS_KEY, 'true');
          window.dispatchEvent(new Event(DISMISS_EVENT));
        }}
        aria-label="Dismiss Agent skills promo"
        className="absolute right-2 top-2 rounded-md p-1 text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
      >
        <X className="size-3.5" aria-hidden />
      </button>
      <div className="flex items-center gap-2 text-[0.65rem] font-semibold uppercase tracking-wider text-fd-muted-foreground">
        <Sparkles className="size-3.5 shrink-0 text-[var(--learning-context)]" aria-hidden />
        Agent skills
      </div>
      <Link
        href="/skills"
        className="mt-2 block text-sm font-semibold text-fd-foreground transition-colors hover:text-fd-primary"
      >
        Browse skills
      </Link>
      <p className="mt-1 text-xs leading-snug text-fd-muted-foreground">
        Installable guides for AI tools — same content as{' '}
        <Link href="/skills.json" prefetch={false} className="font-medium text-fd-primary underline underline-offset-2">
          /skills.json
        </Link>
        .
      </p>
    </div>
  );
}
