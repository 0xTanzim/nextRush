import { SiteHeader } from '@/components/site-header';
import { appConfig } from '@/config/appConfig';
import Link from 'next/link';

const RECOVERY_LINKS = [
  { label: 'Documentation home', href: '/docs' },
  { label: 'Getting started', href: '/docs/getting-started' },
  { label: 'Guides', href: '/docs/guides' },
  { label: 'Packages', href: '/packages' },
  { label: 'API reference', href: '/docs/reference' },
] as const;

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-fd-background">
      <SiteHeader version={appConfig.version} />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-start justify-center px-4 py-16">
        <p className="mb-3 font-mono text-sm text-[var(--ds-text-muted)]">
          404
        </p>
        <h1 className="mb-3 text-3xl font-semibold tracking-[-0.018em] text-fd-foreground">
          This page could not be found
        </h1>
        <p className="mb-8 text-base leading-relaxed text-fd-muted-foreground">
          The link may be outdated or the address may have a typo. Search the docs with the
          button above (or press ⌘K), or start from one of these:
        </p>
        <ul className="flex w-full flex-col divide-y divide-fd-border rounded-lg border border-fd-border bg-fd-card">
          {RECOVERY_LINKS.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className="flex min-h-11 items-center px-4 text-sm font-medium text-fd-foreground transition-colors hover:bg-fd-accent"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
