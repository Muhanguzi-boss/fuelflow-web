import { z } from 'zod';

export const uuid = z.string().uuid('Invalid id');
export const idParams = z.object({ id: uuid });

/** Positive decimal accepted as number or numeric string; kept as a string for exact Decimal arithmetic. */
export const decimalString = (opts: { max?: number; allowZero?: boolean; maxDecimals?: number } = {}) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d+(\.\d+)?$/.test(v), 'Must be a non-negative number')
    // The database column has a fixed scale; without this check PostgreSQL would silently round the entered value.
    .refine((v) => opts.maxDecimals === undefined || (v.split('.')[1]?.length ?? 0) <= opts.maxDecimals, `At most ${opts.maxDecimals} decimal places`)
    .refine((v) => (opts.allowZero ? Number(v) >= 0 : Number(v) > 0), opts.allowZero ? 'Must be 0 or more' : 'Must be greater than 0')
    .refine((v) => Number(v) <= (opts.max ?? 1e11), 'Value is too large');

/** True only for real calendar dates: 2026-02-31 or 2026-13-01 would otherwise roll over to another day. */
const isRealDate = (v: string) => {
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine(isRealDate, 'Not a valid calendar date');
export const dateRange = z.object({ from: dateString.optional(), to: dateString.optional() });
export const isoDate = z.string().datetime({ offset: true }).transform((v) => new Date(v));
export const trimmed = (min = 1, max = 200) => z.string().trim().min(min).max(max);
