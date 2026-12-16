import { z } from 'zod';
import { paginationSchema } from '../../lib/pagination';

export const listQuery = paginationSchema.extend({
  read: z.enum(['all', 'read', 'unread']).default('all'),
  type: z.enum(['LOW_STOCK', 'FUEL_DELIVERY', 'SHIFT_STARTED', 'SHIFT_ENDED', 'SHIFT_RECONCILIATION', 'SALE_RECORDED']).optional(),
});
