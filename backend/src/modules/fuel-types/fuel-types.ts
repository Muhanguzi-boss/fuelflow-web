import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { notFound } from '../../lib/errors';
import { decimalString, idParams, trimmed } from '../../lib/schemas';
import { authenticate, authorize, MANAGERS } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

// ---- validation -----------------------------------------------------------
const createBody = z.object({
  name: trimmed(2, 60),
  code: trimmed(2, 12).transform((v) => v.toUpperCase()).refine((v) => /^[A-Z0-9_-]+$/.test(v), 'Letters, digits, - and _ only'),
  currentUnitPrice: decimalString({ max: 1e7, maxDecimals: 2 }),
});
const updateBody = z
  .object({ name: trimmed(2, 60), currentUnitPrice: decimalString({ max: 1e7, maxDecimals: 2 }), isActive: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

// ---- service ----------------------------------------------------------------
const list = (activeOnly: boolean) =>
  prisma.fuelType.findMany({ where: activeOnly ? { isActive: true } : {}, orderBy: { name: 'asc' } });

async function create(data: z.infer<typeof createBody>) {
  return prisma.fuelType.create({ data });
}

async function update(id: string, data: z.infer<typeof updateBody>) {
  if (!(await prisma.fuelType.findUnique({ where: { id } }))) throw notFound('Fuel type');
  // Changing the price only affects future sales: sales snapshot unitPriceAtSale.
  return prisma.fuelType.update({ where: { id }, data });
}

// ---- routes ---------------------------------------------------------------
export const fuelTypesRouter = Router();
fuelTypesRouter.use(authenticate);

fuelTypesRouter.get(
  '/',
  validate({ query: z.object({ active: z.enum(['true', 'false']).optional() }) }),
  asyncHandler(async (req, res) => {
    res.json({ data: await list((req.query as { active?: string }).active === 'true') });
  }),
);

fuelTypesRouter.post(
  '/',
  authorize(...MANAGERS),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    res.status(201).json({ data: await create(req.body) });
  }),
);

fuelTypesRouter.patch(
  '/:id',
  authorize(...MANAGERS),
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    res.json({ data: await update(req.params.id, req.body) });
  }),
);
