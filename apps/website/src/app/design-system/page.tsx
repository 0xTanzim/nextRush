import type { Metadata } from 'next';
import { DesignSystemPreview } from './design-system-preview';

export const metadata: Metadata = {
  title: 'Design System v6.0 · Visual Learning Engine Preview',
  description:
    'NextRush docs v2 Design System v6.0: OKLCH + P3 tokens, brain-friendly Dual-Coding VisualStage storyboards (Segment Trie, Middleware Onion, DI Scopes, SSE), Zed-style workbench, and 12-role typography specimen.',
};

export default function DesignSystemPage() {
  return <DesignSystemPreview />;
}
