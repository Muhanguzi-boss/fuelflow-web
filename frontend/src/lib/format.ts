import type { NotificationType, PaymentMethod, ShiftStatus, StockStatus } from './types';

const num = (v: string | number | null | undefined) => Number(v ?? 0);

/** Display only: all authoritative arithmetic happens on the server with exact decimals. */
export const rwf = (v: string | number | null | undefined) => `RWF ${Math.round(num(v)).toLocaleString('en-US')}`;
export const litres = (v: string | number | null | undefined) =>
  `${num(v).toLocaleString('en-US', { maximumFractionDigits: 3 })} L`;
export const number = (v: string | number | null | undefined, max = 3) => num(v).toLocaleString('en-US', { maximumFractionDigits: max });

export const dateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
export const dateOnly = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const timeAgo = (iso: string) => {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return dateTime(iso);
};
/** Value for <input type="datetime-local"> in the browser's local zone. */
export const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export const paymentLabel: Record<PaymentMethod, string> = { CASH: 'Cash', MOBILE_MONEY: 'Mobile money', CARD: 'Card' };
export const shiftStatusLabel: Record<ShiftStatus, string> = {
  SCHEDULED: 'Scheduled',
  ACTIVE: 'Active',
  CLOSED: 'Closed',
  RECONCILED: 'Reconciled',
  CANCELLED: 'Cancelled',
};
export const stockLabel: Record<StockStatus, string> = { NORMAL: 'Normal', LOW_STOCK: 'Low stock', EMPTY: 'Empty' };
export const notificationTypeLabel: Record<NotificationType, string> = {
  LOW_STOCK: 'Low stock',
  FUEL_DELIVERY: 'Fuel delivery',
  SHIFT_STARTED: 'Shift started',
  SHIFT_ENDED: 'Shift ended',
  SHIFT_RECONCILIATION: 'Reconciliation',
  SALE_RECORDED: 'Sale',
};

/** Where a notification should take the user. */
export function notificationLink(type: string | null, id: string | null): string | null {
  if (!type) return null;
  switch (type) {
    case 'SALE':
      return id ? `/sales/${id}` : '/sales';
    case 'SHIFT':
      return id ? `/shifts/${id}` : '/shifts';
    case 'TANK':
      return '/inventory';
    case 'DELIVERY':
      return '/deliveries';
    default:
      return null;
  }
}
