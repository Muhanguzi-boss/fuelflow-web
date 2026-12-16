import { z } from 'zod';
import { paginationSchema } from '../../lib/pagination';
import { dateString, decimalString, isoDate, uuid } from '../../lib/schemas';

export const createBody = z.object({
  attendantId: uuid,
  scheduledStartAt: isoDate,
  scheduledEndAt: isoDate,
});

export const startBody = z.object({ openingMeterReading: decimalString({ allowZero: true, max: 1e12, maxDecimals: 3 }) });
export const endBody = z.object({ closingMeterReading: decimalString({ allowZero: true, max: 1e12, maxDecimals: 3 }) });
export const reconcileBody = z.object({ note: z.string().trim().max(1000).optional() });

export const listQuery = paginationSchema.extend({
  status: z.enum(['SCHEDULED', 'ACTIVE', 'CLOSED', 'RECONCILED', 'CANCELLED']).optional(),
  attendantId: uuid.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
});
