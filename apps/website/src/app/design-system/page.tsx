import type { Metadata } from 'next';
import { DesignSystemPreview } from './design-system-preview';

export const metadata: Metadata = {
  title: 'Design System v7.1 · NextRush Docs Primitives',
  description:
    'NextRush docs Design System v7.1: OKLCH + P3 tokens, 12-column editorial grid, fluid type scale, step-by-step motion choreography, interactive runtime visualizers, and 2027 documentation primitives.',
};

export default function DesignSystemPage() {
  return <DesignSystemPreview />;
}
