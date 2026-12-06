import { Features } from '@/components/home/features';
import { Hero } from '@/components/home/hero';
import { HomeExplore } from '@/components/home/home-explore';
import { HomeFooter } from '@/components/home/home-footer';
import { Principles } from '@/components/home/principles';
import { ProofSection } from '@/components/home/proof-section';
import { QuickInstall } from '@/components/home/quick-install';

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-surface-page text-fd-foreground">

      <div className="relative bg-surface-page">
        <Hero />
        <ProofSection />
      </div>

      <QuickInstall />
      <Principles />
      <Features />
      <HomeExplore />
      <HomeFooter />
    </div>
  );
}
