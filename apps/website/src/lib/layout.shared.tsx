import { SiteHeader } from '@/components/site-header';
import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

export function baseOptions(): BaseLayoutProps & { slots: { header: typeof SiteHeader } } {
  return {
    nav: {
      title: 'NextRush',
    },
    slots: {
      header: SiteHeader,
    },
  };
}
