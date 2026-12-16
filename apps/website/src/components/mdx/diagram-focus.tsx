'use client';

import { useEffect } from 'react';

export function DiagramFocus({ label }: { label: string }) {
  useEffect(() => {
    const apply = () => {
      document.querySelectorAll('.mermaid-diagram').forEach((el) => {
        el.setAttribute('tabIndex', '0');
        el.setAttribute('role', 'img');
        el.setAttribute('aria-label', label);
      });
    };

    apply();

    const observer = new MutationObserver(apply);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [label]);

  return null;
}
