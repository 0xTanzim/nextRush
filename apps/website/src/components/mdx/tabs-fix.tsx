'use client';

import { Tabs as FumadocsTabs } from 'fumadocs-ui/components/tabs';
import { useEffect, useRef, type ComponentProps } from 'react';

export function Tabs(props: ComponentProps<typeof FumadocsTabs>) {
  const { 'aria-label': ariaLabel, ...rest } = props;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const selected = ref.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (selected) {
      selected.tabIndex = 0;
    }
    if (ariaLabel) {
      ref.current?.querySelector<HTMLElement>('[role="tablist"]')?.setAttribute('aria-label', ariaLabel);
    }
  }, [ariaLabel]);

  return (
    <div ref={ref}>
      <FumadocsTabs {...rest} />
    </div>
  );
}
