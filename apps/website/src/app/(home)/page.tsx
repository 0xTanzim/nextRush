import { BenchmarkStrip } from '@/components/home/benchmark-strip';
import { Features } from '@/components/home/features';
import { Hero } from '@/components/home/hero';
import { HomeCta } from '@/components/home/home-cta';
import { HomeExplore } from '@/components/home/home-explore';
import { HomeFooter } from '@/components/home/home-footer';
import { Principles } from '@/components/home/principles';
import { QuickInstall } from '@/components/home/quick-install';

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-surface-page text-fd-foreground">

      <div className="relative bg-surface-page">
        <Hero />
      </div>

      <BenchmarkStrip />
      <QuickInstall />
      <Principles />
      <Features />
      <HomeExplore />
      <HomeCta />
      <HomeFooter />
    </div>
  );
}
