import type { ReactNode } from 'react';

interface SetupStepProps {

  number: number;

  title: ReactNode;

  children: ReactNode;
}

interface SetupTimelineProps {
  children: ReactNode;
}

export function SetupTimeline({ children }: SetupTimelineProps) {
  return <div className="setup-timeline my-8">{children}</div>;
}

export function SetupStep({ number, title, children }: SetupStepProps) {
  return (
    <div className="setup-step group">

      <div className="setup-step__rail" aria-hidden>
        <div className="setup-step__circle">{number}</div>
        <div className="setup-step__line" />
      </div>

      <div className="setup-step__body">
        <h3 className="setup-step__title">{title}</h3>
        <div className="setup-step__content">{children}</div>
      </div>
    </div>
  );
}
