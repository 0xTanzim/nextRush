import type { Metadata } from 'next';
import { TutorialHub } from '@/components/tutorial/tutorial-hub';

export const metadata: Metadata = {
  title: 'Interactive Tutorial · NextRush',
  description:
    'Learn NextRush step by step in your browser with 8 real interactive chapters, live TelemetryObserver traces, and automated checkpoints.',
};

export default function TutorialPage() {
  return <TutorialHub />;
}
