import { Fragment, type CSSProperties } from 'react';

const CONCEPTS = new Set(['Application', 'Middleware', 'Router', 'Context']);

const stepAccent: Record<string, string> = {
  Application: 'var(--learning-application)',
  Middleware: 'var(--learning-middleware)',
  Router: 'var(--learning-router)',
  Context: 'var(--learning-context)',
};

export function MentalModelFlow({ steps }: { steps: string[] }) {
  return (
    <ol className="mm-flow not-prose" aria-label="Request flow through NextRush">
      {steps.map((step, i) => {
        const isLast = i === steps.length - 1;
        const isConcept = CONCEPTS.has(step);
        const accent = stepAccent[step];
        const style = isConcept ? ({ '--mm-accent': accent } as CSSProperties) : undefined;
        const slug = step.toLowerCase();

        return (
          <Fragment key={step}>
            {isConcept ? (
              <li className="mm-flow__stop" data-concept="" style={style}>
                <a
                  href={`#${slug}`}
                  aria-label={`Jump to the ${step} concept`}
                  className="mm-flow__link"
                >
                  {step}
                </a>
              </li>
            ) : (
              <li className="mm-flow__stop" style={style}>
                {step}
              </li>
            )}
            {!isLast ? <li className="mm-flow__connector" aria-hidden="true" /> : null}
          </Fragment>
        );
      })}
    </ol>
  );
}