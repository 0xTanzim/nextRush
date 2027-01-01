import type { Metadata } from 'next';
import { PlaygroundStudio } from '@/components/playground/playground-studio';

export const metadata: Metadata = {
  title: 'Playground · NextRush',
  description:
    'Run real NextRush Functional and Class-Based TypeScript APIs directly inside your browser with live TelemetryObserver traces, nextrush.error.v1 inspection, and zero-server URL sharing.',
};

export default function PlaygroundPage() {
  return <PlaygroundStudio />;
}
