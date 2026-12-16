import type { ReactNode } from 'react';
import { cn } from './ui';

/** Horizontally scrollable table wrapper with consistent styling. */
export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full min-w-[36rem] text-left text-sm', className)}>{children}</table>
    </div>
  );
}
export const Th = ({ children, right }: { children?: ReactNode; right?: boolean }) => (
  <th scope="col" className={cn('whitespace-nowrap bg-slate-50 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500', right && 'text-right')}>
    {children}
  </th>
);
export const Td = ({ children, right, className }: { children?: ReactNode; right?: boolean; className?: string }) => (
  <td className={cn('whitespace-nowrap border-t border-slate-100 px-4 py-3 text-slate-700', right && 'text-right tabular-nums', className)}>{children}</td>
);
