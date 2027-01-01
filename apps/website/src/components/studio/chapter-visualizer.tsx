'use client';

import dynamic from 'next/dynamic';

export type ChapterVisualizerId =
  | 'ir-compiler'
  | 'segment-trie'
  | 'context-anatomy'
  | 'middleware-onion'
  | 'validation-gate'
  | 'error-shield'
  | 'auth-pipeline'
  | 'di-scope';

const IrCompilerVisualizer = dynamic(
  () => import('@/components/visuals/ir-compiler-visualizer').then((m) => m.IrCompilerVisualizer),
  { ssr: false },
);
const SegmentTrieVisualizer = dynamic(
  () => import('@/components/visuals/segment-trie-visualizer').then((m) => m.SegmentTrieVisualizer),
  { ssr: false },
);
const ContextAnatomyVisualizer = dynamic(
  () => import('@/components/visuals/context-anatomy-visualizer').then((m) => m.ContextAnatomyVisualizer),
  { ssr: false },
);
const MiddlewareOnionVisualizer = dynamic(
  () => import('@/components/visuals/middleware-onion-visualizer').then((m) => m.MiddlewareOnionVisualizer),
  { ssr: false },
);
const ValidationGateVisualizer = dynamic(
  () => import('@/components/visuals/validation-gate-visualizer').then((m) => m.ValidationGateVisualizer),
  { ssr: false },
);
const ErrorShieldVisualizer = dynamic(
  () => import('@/components/visuals/error-shield-visualizer').then((m) => m.ErrorShieldVisualizer),
  { ssr: false },
);
const AuthPipelineVisualizer = dynamic(
  () => import('@/components/visuals/auth-pipeline-visualizer').then((m) => m.AuthPipelineVisualizer),
  { ssr: false },
);
const DiScopeVisualizer = dynamic(
  () => import('@/components/visuals/di-scope-visualizer').then((m) => m.DiScopeVisualizer),
  { ssr: false },
);

export function ChapterVisualizer({ id }: { readonly id: ChapterVisualizerId }) {
  switch (id) {
    case 'ir-compiler':
      return <IrCompilerVisualizer />;
    case 'segment-trie':
      return <SegmentTrieVisualizer />;
    case 'context-anatomy':
      return <ContextAnatomyVisualizer />;
    case 'middleware-onion':
      return <MiddlewareOnionVisualizer />;
    case 'validation-gate':
      return <ValidationGateVisualizer />;
    case 'error-shield':
      return <ErrorShieldVisualizer />;
    case 'auth-pipeline':
      return <AuthPipelineVisualizer />;
    case 'di-scope':
      return <DiScopeVisualizer />;
  }
}
