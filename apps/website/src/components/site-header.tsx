'use client';

import { AskAiTrigger } from '@/components/ask-ai-trigger';
import { GitHubIcon } from '@/components/icons/github-icon';
import { Logo } from '@/components/logo';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/cn';
import { useSearchContext } from 'fumadocs-ui/contexts/search';
import { SidebarTrigger } from 'fumadocs-ui/layouts/docs/slots/sidebar';
import { ChevronDown, Menu, Moon, Search, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ComponentProps, useEffect, useRef, useState, useSyncExternalStore } from 'react';

function subscribeNoop() {
  return () => {};
}

function useIsMounted(): boolean {
  return useSyncExternalStore(subscribeNoop, () => true, () => false);
}

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-page)]';

function useIsMac(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent),
    () => false,
  );
}

const NAV_LINKS = [
  { text: 'Documentation', href: '/docs' },
  { text: 'Tenant', href: '/docs/tenancy' },
  { text: 'Auth', href: '/docs/auth' },
  { text: 'Packages', href: '/packages' },
  { text: 'Reference', href: '/docs/reference' },
  { text: 'Blog', href: '/blog' },
  { text: 'Skills', href: '/skills' },
] as const;

function isActive(pathname: string, href: string): boolean {
  if (href === '/docs') {
    return (
      pathname === '/docs' ||
      (pathname.startsWith('/docs/') &&
        !pathname.startsWith('/docs/reference') &&
        !pathname.startsWith('/docs/tenancy') &&
        !pathname.startsWith('/docs/auth'))
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useIsMounted();
  const isDark = mounted && resolvedTheme === 'dark';

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground',
        FOCUS_RING
      )}
    >
      {mounted && resolvedTheme === 'dark' ? (
        <Sun className="size-4" aria-hidden />
      ) : (
        <Moon className="size-4" aria-hidden />
      )}
    </button>
  );
}

function MobileNavMenu({ pathname, version }: { pathname: string; version: string }) {
  const activeLink = NAV_LINKS.find((link) => isActive(pathname, link.href));
  const activeLabel = activeLink ? activeLink.text : 'Menu';

  return (
    <Popover>
      <PopoverTrigger
        aria-label="Open site navigation"
        className={cn(
          'inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-fd-border bg-fd-card px-2.5 text-sm font-medium text-fd-foreground shadow-xs transition-colors hover:bg-fd-accent lg:hidden',
          FOCUS_RING
        )}
      >
        <Menu className="size-4 text-fd-muted-foreground sm:hidden" aria-hidden />
        <span className="hidden max-w-[7.5rem] truncate sm:inline">{activeLabel}</span>
        <ChevronDown className="size-3.5 text-fd-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Site navigation" className="w-56 p-1.5">
        <div className="flex flex-col gap-0.5">
          {NAV_LINKS.map((link) => {
            const active = isActive(pathname, link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-10 items-center justify-between rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-fd-primary/10 text-fd-primary'
                    : 'text-fd-muted-foreground hover:bg-fd-accent hover:text-fd-foreground',
                  FOCUS_RING
                )}
              >
                <span>{link.text}</span>
                {active ? <span className="size-1.5 rounded-full bg-fd-primary" aria-hidden /> : null}
              </Link>
            );
          })}
        </div>
        <div className="mt-2 flex items-center justify-between border-t border-fd-border px-2 pt-2 text-xs text-fd-muted-foreground">
          <span>Version</span>
          <span className="font-mono text-fd-foreground">v{version}</span>
        </div>
        <Link
          href="https://github.com/0xTanzim/nextrush"
          target="_blank"
          rel="noreferrer"
          className={cn(
            'mt-1 flex min-h-10 items-center gap-2 rounded-md px-2.5 py-2 text-sm font-medium text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground sm:hidden',
            FOCUS_RING
          )}
        >
          <GitHubIcon className="size-4" />
          GitHub
        </Link>
      </PopoverContent>
    </Popover>
  );
}

function SkipToContent({ pathname }: { pathname: string }) {
  const ref = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const main = document.getElementById('nd-home-layout');
    if (!main) {
      ref.current?.setAttribute('hidden', '');
      return;
    }
    main.setAttribute('tabindex', '-1');
    ref.current?.removeAttribute('hidden');
  }, [pathname]);

  return (
    <a
      ref={ref}
      href="#nd-home-layout"
      className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-1.5 focus:z-50 focus:rounded-md focus:border focus:border-fd-border focus:bg-[var(--surface-card)] focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-fd-foreground focus:shadow-home focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-page)]"
    >
      Skip to content
    </a>
  );
}

const DEFAULT_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '';

export function SiteHeader({
  version = DEFAULT_VERSION,
  ...headerProps
}: ComponentProps<'header'> & { version?: string }) {
  const pathname = usePathname();
  const { open: searchOpen, setOpenSearch } = useSearchContext();
  const [askOpen, setAskOpen] = useState(false);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const askOpenRef = useRef(askOpen);

  useEffect(() => {
    askOpenRef.current = askOpen;
  }, [askOpen]);
  const prevSearchOpen = useRef(searchOpen);

  useEffect(() => {
    const wasOpen = prevSearchOpen.current;
    prevSearchOpen.current = searchOpen;
    if (!wasOpen || searchOpen) return;
    for (const delay of [0, 100, 300, 600, 1000]) {
      window.setTimeout(() => {
        const active = document.activeElement;
        if (askOpenRef.current) return;
        const inClosingDialog = active instanceof HTMLElement && !!active.closest('[role="dialog"]');
        if (active === document.body || inClosingDialog || (active instanceof HTMLElement && !active.isConnected)) {
          searchButtonRef.current?.focus();
        }
      }, delay);
    }
  }, [searchOpen]);
  const isDocsRoute = pathname.startsWith('/docs');
  const isMac = useIsMac();

  return (
    <header
      {...headerProps}
      className={cn(
        '[grid-area:header] sticky top-0 z-40',

        'flex h-[var(--fd-nav-height)] w-full items-center gap-2 sm:gap-3',
        'overflow-x-clip border-b border-fd-border/70 bg-[var(--surface-page)]',
        'px-3 sm:px-4 lg:px-5'
      )}
    >
      {!isDocsRoute ? <SkipToContent pathname={pathname} /> : null}

      <div className="flex shrink-0 items-center justify-start gap-1 sm:gap-1.5">
        {isDocsRoute ? (
          <SidebarTrigger
            className={cn(
              '-ms-1 inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground md:hidden',
              FOCUS_RING
            )}
            aria-label="Open documentation sidebar"
          >
            <Menu className="size-5" aria-hidden />
          </SidebarTrigger>
        ) : null}

        <Link
          href="/"
          aria-label="NextRush home"
          className={cn(
            'inline-flex shrink-0 items-center gap-2 rounded-lg px-0.5 py-1 text-fd-foreground transition-colors hover:bg-fd-accent sm:px-1',
            isDocsRoute && 'md:hidden',
            FOCUS_RING
          )}
        >
          <Logo className="size-5 shrink-0" aria-hidden />

          <span
            className={cn(
              'text-sm font-semibold tracking-tight text-fd-foreground',
              isDocsRoute ? 'hidden sm:inline lg:hidden' : 'inline'
            )}
          >
            NextRush
          </span>
        </Link>
      </div>

      <nav
        aria-label="Site navigation"
        className={cn(
          'hidden h-full items-stretch gap-0.5 lg:flex',
          isDocsRoute
            ? 'min-w-0 flex-1 justify-center'
            : 'absolute left-1/2 top-0 -translate-x-1/2'
        )}
      >
        {NAV_LINKS.map((link) => {
          const active = isActive(pathname, link.href);
          return (
            <Link
              key={link.href}
              href={link.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative inline-flex shrink-0 items-center whitespace-nowrap px-2 text-sm font-medium transition-colors xl:px-3',
                active
                  ? 'text-fd-primary'
                  : 'text-fd-muted-foreground hover:text-fd-foreground',
                FOCUS_RING
              )}
            >
              {link.text}
              {active ? (
                <span
                  aria-hidden
                  className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-fd-primary xl:inset-x-3"
                />
              ) : null}
            </Link>
          );
        })}
      </nav>

      {isDocsRoute ? (
        <div className="min-w-0 flex-1 lg:hidden" aria-hidden />
      ) : (
        <div className="min-w-0 flex-1" aria-hidden />
      )}

      <div className="flex shrink-0 items-center justify-end gap-1 sm:gap-1.5">
        <button
          ref={searchButtonRef}
          type="button"
          onClick={() => {
            setAskOpen(false);
            setOpenSearch(true);
          }}
          aria-label="Search"
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-lg border border-fd-border bg-fd-card',
            'px-2 text-sm text-fd-muted-foreground shadow-xs transition-colors',
            'hover:border-fd-foreground/25 hover:text-fd-foreground',
            'sm:px-2.5',
            FOCUS_RING
          )}
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="hidden md:inline">Search</span>
          <kbd className="pointer-events-none hidden select-none items-center gap-0.5 rounded border border-fd-border bg-fd-muted/50 px-1 font-mono text-[0.65rem] text-fd-muted-foreground xl:inline-flex">
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        </button>

        <Link
          href="https://github.com/0xTanzim/nextrush"
          target="_blank"
          rel="noreferrer"
          aria-label="GitHub"
          className={cn(
            'hidden size-9 shrink-0 items-center justify-center rounded-lg text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground sm:inline-flex',
            FOCUS_RING
          )}
        >
          <GitHubIcon className="size-4" />
        </Link>

        <ThemeToggle />
        <AskAiTrigger open={askOpen} onOpenChange={setAskOpen} />

        <span className="hidden shrink-0 items-center pl-1 font-mono text-xs font-medium text-fd-muted-foreground min-[1280px]:inline-flex">
          v{version}
        </span>

        {!isDocsRoute ? <MobileNavMenu pathname={pathname} version={version} /> : null}
      </div>
    </header>
  );
}
