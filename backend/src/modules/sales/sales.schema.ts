import { z } from 'zod';
import { paginationSchema } from '../../lib/pagination';
import { dateString, decimalString, uuid } from '../../lib/schemas';

const paymentMethod = z.enum(['CASH', 'MOBILE_MONEY', 'CARD']);

// Deliberately no price / total / shift / attendant fields: those are never accepted from the client.
export const createBody = z
  .object({
    pumpId: uuid,
    fuelTypeId: uuid.optional(),
    quantityLitres: decimalString({ max: 100000 }).refine((v) => !/\.\d{4,}/.test(v), 'At most 3 decimal places'),
    paymentMethod,
    idempotencyKey: z.string().trim().min(8).max(100).optional(),
  })
  .strict();

export const listQuery = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  fuelTypeId: uuid.optional(),
  pumpId: uuid.optional(),
  attendantId: uuid.optional(),
  paymentMethod: paymentMethod.optional(),
});
