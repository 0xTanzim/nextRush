import type { ReactNode } from 'react';

export default function DesignSystemLayout({ children }: { readonly children: ReactNode }) {
  return <div className="ds-v4">{children}</div>;
}
