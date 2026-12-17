'use client';

import { TOC, TOCPopover, TOCProvider, type TOCProps } from 'fumadocs-ui/layouts/docs/page/slots/toc';

function TocWithLandmark(props: TOCProps) {
  return (
    <TOC
      {...props}
      container={{
        ...(props.container ?? {}),
        role: 'navigation',
        'aria-label': 'On this page',
      }}
    />
  );
}

export const docsTocSlots = {
  provider: TOCProvider,
  main: TocWithLandmark,
  popover: TOCPopover,
};
