import { appConfig } from '@/config/appConfig';
import { SiteHeader } from '@/components/site-header';
import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {

      title: 'NextRush',
      component: <SiteHeader version={appConfig.version} />,
    },
  };
}
