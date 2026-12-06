const DEFAULT_STEPS = ['Choose', 'Install', 'Verify', 'Done'] as const;

interface StepTrackerProps {

  steps?: readonly string[];

  current?: number;
  className?: string;
}

export function StepTracker({ steps, current = 1, className }: StepTrackerProps) {
  const list = steps ?? DEFAULT_STEPS;
  return (
    <ol
      className={`step-tracker not-prose ${className ?? ''}`}
      aria-label="Page progress"
    >
      {list.map((label, i) => {
        const isDone = i < current;
        const isCurrent = i === current;
        return (
          <li
            key={label}
            className={`step-tracker__step ${isDone ? 'is-done' : ''} ${isCurrent ? 'is-current' : ''}`}
          >
            <span className="step-tracker__mark" aria-hidden>
              {isDone ? '✓' : i + 1}
            </span>
            <span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}