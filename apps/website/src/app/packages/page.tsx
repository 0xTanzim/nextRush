import { PackageCatalog } from '@/components/packages/package-catalog';
import { packageRegistry } from '@/lib/package-registry';
import { toAbsoluteUrl } from '@/config/appConfig';
import { Package } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Packages',
  description: 'Browse all 41 NextRush packages by category, type, and status.',
  alternates: {
    canonical: toAbsoluteUrl('/packages'),
  },
};

export default function PackagesPage() {
  return (
    <main className="relative mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-72"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 55% 90% at 62% -20%, color-mix(in srgb, var(--brand-500) 10%, transparent), transparent 68%)',
        }}
      />
      <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-fd-border bg-fd-card/80 px-3 py-1 text-xs font-medium text-fd-muted-foreground">
        <Package className="size-3.5 text-[var(--learning-context)]" aria-hidden />
        {packageRegistry.length} packages
      </div>
      <h1 className="relative mb-4 text-4xl font-bold tracking-tight">Packages</h1>
      <p className="relative mb-10 max-w-2xl text-fd-muted-foreground">
        Every published NextRush package — core, class runtime, middleware, extensions,
        adapters, and tooling. Install only what you need.
      </p>

      <PackageCatalog packages={packageRegistry} />
    </main>
  );
}
