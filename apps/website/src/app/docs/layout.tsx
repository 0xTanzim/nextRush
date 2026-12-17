import { HiddenNavTitle } from '@/components/hidden-nav-title';
import { SidebarKeyNav } from '@/components/sidebar-key-nav';
import { SkipLinkRelocator } from '@/components/skip-link-relocator';
import { CollapsePreservingFolder } from '@/components/sidebar/collapse-preserving-folder';
import { SkillsSidebarPromo } from '@/components/skills-sidebar-promo';
import { baseOptions } from '@/lib/layout.shared';
import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import Link from 'next/link';

function SidebarFooterLinks() {
  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-fd-border pt-3 pb-16">
      <div className="flex flex-col gap-1 lg:hidden">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-fd-muted-foreground">
          Navigation
        </span>
        <div className="grid grid-cols-2 gap-1 text-xs">
          <Link href="/docs" className="rounded-md p-1 hover:bg-fd-accent text-fd-muted-foreground hover:text-fd-accent-foreground font-medium">
            Docs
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

export default function Layout({ children }: LayoutProps<'/docs'>) {
  return (
    <DocsLayout
      tree={source.getPageTree()}
      {...baseOptions()}
      searchToggle={{ enabled: false }}
      themeSwitch={{ enabled: false }}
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
