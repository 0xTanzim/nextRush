import { Logo } from '@/components/logo';
import { SiteHeader } from '@/components/site-header';
import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

export function baseOptions(): BaseLayoutProps & { slots: { header: typeof SiteHeader } } {
  return {
    nav: {
      title: (
        <span className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight">
          <Logo className="size-5 shrink-0" aria-hidden />
          <span>NextRush</span>
        </span>
      ),
    },
    slots: {
      header: SiteHeader,
    },
  };
}
