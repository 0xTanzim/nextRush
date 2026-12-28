import type { Metadata } from 'next';
import { DesignSystemPreview } from './design-system-preview';

export const metadata: Metadata = {
  title: 'Design System v7.0 · NextRush Docs Primitives',
  description:
    'NextRush docs Design System v7.0: OKLCH + P3 tokens, interactive runtime visualizers, PipelineStepper, strict OKLCH Mermaid DiagramFrame, and 2027 documentation primitives.',
};

export default function DesignSystemPage() {
  return <DesignSystemPreview />;
}
