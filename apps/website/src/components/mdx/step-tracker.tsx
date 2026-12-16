const DEFAULT_STEPS = ['Choose', 'Install', 'Verify', 'Done'] as const;

interface StepTrackerProps {

  steps?: readonly string[];

  hrefs?: readonly string[];

  current?: number;
  className?: string;
}

export function StepTracker({ steps, hrefs, current = 1, className }: StepTrackerProps) {
  const list = steps ?? DEFAULT_STEPS;
  return (
    <ol
      className={`step-tracker not-prose ${className ?? ''}`}
      aria-label="Page progress"
    >
      {list.map((label, i) => {
        const isDone = i < current;
        const isCurrent = i === current;
        const inner = (
          <>
            <span className="step-tracker__mark" aria-hidden>
              {isDone ? '✓' : i + 1}
            </span>
            <span>{label}</span>
          </>
        );
        return (
          <li
            key={label}
            className={`step-tracker__step ${isDone ? 'is-done' : ''} ${isCurrent ? 'is-current' : ''}`}
          >
            {hrefs?.[i] ? (
              <a href={hrefs[i]} className="step-tracker__link">
                {inner}
              </a>
            ) : (
              inner
            )}
          </li>
        );
      })}
    </ol>
  );
}