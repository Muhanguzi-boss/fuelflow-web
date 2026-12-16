import { z } from 'zod';
import { paginationSchema } from '../../lib/pagination';
import { dateString, decimalString, isoDate, trimmed, uuid } from '../../lib/schemas';

export const createBody = z.object({
  supplierId: uuid,
  tankId: uuid,
  fuelTypeId: uuid,
  quantityLitres: decimalString({ max: 1e8, maxDecimals: 3 }),
  unitCost: decimalString({ allowZero: true, max: 1e7, maxDecimals: 2 }),
  invoiceReference: trimmed(1, 60),
  deliveredAt: isoDate,
});

export const listQuery = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  supplierId: uuid.optional(),
  tankId: uuid.optional(),
  fuelTypeId: uuid.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
});
