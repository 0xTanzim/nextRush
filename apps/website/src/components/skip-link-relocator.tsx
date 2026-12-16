'use client';

import { useEffect } from 'react';

export function SkipLinkRelocator() {
  useEffect(() => {
    const link = document.querySelector<HTMLAnchorElement>('a[href="#nd-page"]');
    const header = document.querySelector('header');
    document.getElementById('nd-page')?.setAttribute('tabindex', '-1');
    if (link && header && !header.contains(link)) {
      const hadFocus = document.activeElement === link;
      header.prepend(link);
      if (hadFocus) {
        link.focus();
      }
    }
  }, []);

  return null;
}
