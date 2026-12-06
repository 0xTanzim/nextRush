import type { ReactNode } from 'react';

interface WizardStepProps {

  number: number;

  title: ReactNode;

  children: ReactNode;
}

interface WizardFlowProps {
  children: ReactNode;
}

export function WizardFlow({ children }: WizardFlowProps) {
  return <div className="not-prose my-6">{children}</div>;
}

export function WizardStep({ number, title, children }: WizardStepProps) {
  return (
    <div className="flex gap-4 group">

      <div className="flex-shrink-0 flex flex-col items-center w-8">
        <div className="size-8 rounded-full bg-[var(--brand-link)] text-white flex items-center justify-center text-sm font-bold shadow-sm">
          {number}
        </div>
        <div className="w-px flex-1 bg-[var(--bg-border)] group-last:hidden mt-1 mb-1" />
      </div>

      <div className="pb-5 group-last:pb-0 min-w-0 flex-1">
        <h3 className="text-base font-semibold text-[var(--text-primary)] mt-1">
          {title}
        </h3>
        <div className="mt-2 text-[var(--text-secondary)] [&_p]:text-[var(--text-secondary)]">
          {children}
        </div>
      </div>
    </div>
  );
}
