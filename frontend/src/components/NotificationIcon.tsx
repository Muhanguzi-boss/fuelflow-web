import { ClipboardCheck, Fuel, Play, Receipt, Square, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { NotificationType } from '../lib/types';
import { cn } from './ui';

const map: Record<NotificationType, { icon: LucideIcon; cls: string }> = {
  LOW_STOCK: { icon: TriangleAlert, cls: 'bg-amber-100 text-amber-700' },
  FUEL_DELIVERY: { icon: Fuel, cls: 'bg-sky-100 text-sky-700' },
  SHIFT_STARTED: { icon: Play, cls: 'bg-emerald-100 text-emerald-700' },
  SHIFT_ENDED: { icon: Square, cls: 'bg-slate-200 text-slate-700' },
  SHIFT_RECONCILIATION: { icon: ClipboardCheck, cls: 'bg-orange-100 text-orange-700' },
  SALE_RECORDED: { icon: Receipt, cls: 'bg-emerald-100 text-emerald-700' },
};

export function NotificationIcon({ type }: { type: NotificationType }) {
  const { icon: Icon, cls } = map[type];
  return (
    <span className={cn('mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full', cls)} aria-hidden>
      <Icon className="size-4" />
    </span>
  );
}
