'use client';

import { useEffect } from 'react';

export function SidebarKeyNav() {
  useEffect(() => {
    const asides = [...document.querySelectorAll<HTMLElement>('aside')];
    const cleanups: Array<() => void> = [];

    for (const aside of asides) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const items = [...aside.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')].filter(
          (el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0,
        );
        const index = items.indexOf(document.activeElement as HTMLElement);
        if (index < 0) return;
        const next = items[index + (event.key === 'ArrowDown' ? 1 : -1)];
        if (next) {
          event.preventDefault();
          next.focus();
        }
      };

      aside.addEventListener('keydown', onKeyDown);
      cleanups.push(() => aside.removeEventListener('keydown', onKeyDown));
    }

    return () => cleanups.forEach((fn) => fn());
  }, []);

  return null;
}
