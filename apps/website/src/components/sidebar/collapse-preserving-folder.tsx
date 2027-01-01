'use client';

import { usePathname } from 'fumadocs-core/framework';
import {
  SidebarFolder,
  SidebarFolderContent,
  SidebarFolderLink,
  SidebarFolderTrigger,
  useFolder,
  useFolderDepth,
} from 'fumadocs-ui/components/sidebar/base';
import { cva } from 'class-variance-authority';
import type { ReactNode } from 'react';
import type * as PageTree from 'fumadocs-core/page-tree';

function normalizePath(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

function isLinkActive(href: string, pathname: string): boolean {
  return normalizePath(href) === normalizePath(pathname);
}

const itemVariants = cva(
  'relative flex flex-row items-center gap-2 rounded-lg p-2 text-start text-fd-muted-foreground wrap-anywhere [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        link:
          'transition-colors hover:bg-fd-accent/50 hover:text-fd-accent-foreground/80 hover:transition-none data-[active=true]:bg-fd-primary/10 data-[active=true]:text-fd-primary data-[active=true]:hover:transition-colors',
        button: 'transition-colors hover:bg-fd-accent/50 hover:text-fd-accent-foreground/80 hover:transition-none',
      },
      highlight: {
        true:
          "data-[active=true]:before:content-[''] data-[active=true]:before:bg-[var(--ds-fn)] data-[active=true]:before:absolute data-[active=true]:before:w-[2px] data-[active=true]:before:rounded-full data-[active=true]:before:inset-y-1.5 data-[active=true]:before:inset-s-2.5",
      },
    },
  },
);

function getItemOffset(depth: number): string {
  return `calc(${2 + 3 * depth} * var(--spacing))`;
}

export function CollapsePreservingFolder({
  item,
  children,
}: {
  item: PageTree.Folder;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const containsActivePath = usePathContainsFolder(item, pathname);

  return (
    <SidebarFolder
      defaultOpen={containsActivePath || (item.defaultOpen ?? false)}
      collapsible={item.collapsible}
    >
      {item.index ? (
        <StyledFolderLink href={item.index.url} external={item.index.external} pathname={pathname}>
          {item.icon}
          {item.name}
        </StyledFolderLink>
      ) : (
        <StyledFolderTrigger>
          {item.icon}
          {item.name}
        </StyledFolderTrigger>
      )}
      <StyledFolderContent>{children}</StyledFolderContent>
    </SidebarFolder>
  );
}

function StyledFolderTrigger({ children }: { children: ReactNode }) {
  const { depth, collapsible } = useFolder() ?? { depth: 1, collapsible: true };
  return (
    <SidebarFolderTrigger
      className={itemVariants({ variant: collapsible ? 'button' : undefined, className: 'w-full' })}
      style={{ paddingInlineStart: getItemOffset(depth - 1) }}
      data-folder-label
    >
      {children}
    </SidebarFolderTrigger>
  );
}

function StyledFolderLink({
  href,
  external,
  pathname,
  children,
}: {
  href: string;
  external?: boolean;
  pathname: string;
  children: ReactNode;
}) {
  const depth = useFolderDepth();
  return (
    <SidebarFolderLink
      href={href}
      external={external}
      active={isLinkActive(href, pathname)}
      className={itemVariants({ variant: 'link', highlight: depth > 1, className: 'w-full' })}
      data-folder-label
      style={{ paddingInlineStart: getItemOffset(depth - 1) }}
    >
      {children}
    </SidebarFolderLink>
  );
}

function StyledFolderContent({ children }: { children: ReactNode }) {
  const depth = useFolderDepth();
  return (
    <SidebarFolderContent
      className={
        depth === 1
          ? "relative before:content-[''] before:absolute before:w-px before:inset-y-1 before:bg-fd-border before:inset-s-2.5"
          : 'relative'
      }
    >
      <div className="flex flex-col gap-0.5 pt-0.5">{children}</div>
    </SidebarFolderContent>
  );
}

function usePathContainsFolder(item: PageTree.Folder, pathname: string): boolean {
  const normalized = normalizePath(pathname);

  function walk(node: PageTree.Folder): boolean {
    if (node.index && normalizePath(node.index.url) === normalized) return true;
    return node.children.some((child) => {
      if (child.type === 'folder') return walk(child);
      if (child.type === 'page') return normalizePath(child.url) === normalized;
      return false;
    });
  }

  return walk(item);
}
