import type { ReactNode } from 'react';
import { reveal } from '../reveal';

/** Why something didn't work, shown where it was tried and scrolled into view if it isn't. */
export function Problem({ id, className = '', children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" ref={reveal} className={`scroll-mb-28 text-sm text-expense ${className}`}>
      {children}
    </p>
  );
}
