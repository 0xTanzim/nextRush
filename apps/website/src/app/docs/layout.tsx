import { SidebarKeyNav } from '@/components/sidebar-key-nav';
import { SkipLinkRelocator } from '@/components/skip-link-relocator';
import { CollapsePreservingFolder } from '@/components/sidebar/collapse-preserving-folder';
import { SkillsSidebarPromo } from '@/components/skills-sidebar-promo';
import { baseOptions } from '@/lib/layout.shared';
import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { BookOpen, Building2, Code2, KeyRound, LifeBuoy, Network } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

function TabIcon({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)]">
      {children}
    </span>
  );
}

function SidebarFooterLinks() {
  return (
    <div className="flex flex-col gap-3 pb-4">
      <div className="flex flex-col gap-1 lg:hidden">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-fd-muted-foreground">
          Navigation
        </span>
        <div className="grid grid-cols-2 gap-1 text-xs">
          <Link href="/docs" className="rounded-md p-1 hover:bg-fd-accent text-fd-muted-foreground hover:text-fd-accent-foreground font-medium">
            Docs
          </Link>
          <Link href="/docs/tenancy" className="rounded-md p-1 hover:bg-fd-accent text-fd-muted-foreground hover:text-fd-accent-foreground font-medium">
            Tenant
          </Link>
          <Link href="/docs/auth" className="rounded-md p-1 hover:bg-fd-accent text-fd-muted-foreground hover:text-fd-accent-foreground font-medium">
            Auth
          </Link>
          <Link href="/packages" className="rounded-md p-1 hover:bg-fd-accent text-fd-muted-foreground hover:text-fd-accent-foreground font-medium">
            Packages
          </Link>
          <Link href="/docs/reference" className="rounded-md p-1 hover:bg-fd-accent text-fd-muted-foreground hover:text-fd-accent-foreground font-medium">
            Reference
          </Link>
          <Link href="/blog" className="rounded-md p-1 hover:bg-fd-accent text-fd-muted-foreground hover:text-fd-accent-foreground font-medium">
            Blog
          </Link>
        </div>
      </div>

      <SkillsSidebarPromo />

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fd-muted-foreground">
        <Link href="/" className="hover:text-fd-accent-foreground">
          Home
        </Link>
        <Link href="/skills" className="hover:text-fd-accent-foreground">
          Skills
        </Link>
        <Link
          href="https://github.com/0xTanzim/nextrush"
          target="_blank"
          rel="noreferrer"
          className="hover:text-fd-accent-foreground"
        >
          GitHub
        </Link>
      </div>
    </div>
  );
}

function buildTabUrls(prefixes: readonly string[], includeExactRoot = false): Set<string> {
  const urls = new Set<string>();
  if (includeExactRoot) urls.add('/docs');
  for (const page of source.getPages()) {
    if (prefixes.some((p) => page.url === p || page.url.startsWith(`${p}/`))) {
      urls.add(page.url);
    }
  }
  return urls;
}

export default function Layout({ children }: LayoutProps<'/docs'>) {
  const docsTabs = [
    {
      title: 'Docs',
      description: 'Core guides & production',
      icon: (
        <TabIcon>
          <BookOpen className="size-3" aria-hidden="true" />
        </TabIcon>
      ),
      url: '/docs',
      urls: buildTabUrls(
        ['/docs/getting-started', '/docs/concepts', '/docs/guides', '/docs/recipes', '/docs/production'],
        true,
      ),
    },
    {
      title: 'Tenant',
      description: 'Multi-tenant isolation',
      icon: (
        <TabIcon>
          <Building2 className="size-3" aria-hidden="true" />
        </TabIcon>
      ),
      url: '/docs/tenancy',
      urls: buildTabUrls(['/docs/tenancy']),
    },
    {
      title: 'Auth',
      description: 'Identity, guards & RBAC',
      icon: (
        <TabIcon>
          <KeyRound className="size-3" aria-hidden="true" />
        </TabIcon>
      ),
      url: '/docs/auth',
      urls: buildTabUrls(['/docs/auth']),
    },
    {
      title: 'Reference',
      description: '51 packages & errors',
      icon: (
        <TabIcon>
          <Code2 className="size-3" aria-hidden="true" />
        </TabIcon>
      ),
      url: '/docs/reference',
      urls: buildTabUrls(['/docs/reference', '/docs/errors']),
    },
    {
      title: 'Architecture',
      description: 'IR compiler & RFCs',
      icon: (
        <TabIcon>
          <Network className="size-3" aria-hidden="true" />
        </TabIcon>
      ),
      url: '/docs/architecture',
      urls: buildTabUrls(['/docs/architecture']),
    },
    {
      title: 'Support',
      description: 'FAQ, help & community',
      icon: (
        <TabIcon>
          <LifeBuoy className="size-3" aria-hidden="true" />
        </TabIcon>
      ),
      url: '/docs/help/faq',
      urls: buildTabUrls(['/docs/help', '/docs/community']),
    },
  ];

  return (
    <DocsLayout
      tree={source.getPageTree()}
      {...baseOptions()}
      searchToggle={{ enabled: false }}
      themeSwitch={{ enabled: false }}
      tabs={docsTabs}
      sidebar={{
        footer: <SidebarFooterLinks />,
        components: { Folder: CollapsePreservingFolder },
      }}
    >
      <SidebarKeyNav />
      <SkipLinkRelocator />
      {children}
    </DocsLayout>
  );
}
