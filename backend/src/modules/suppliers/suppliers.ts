import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { notFound } from '../../lib/errors';
import { idParams, trimmed } from '../../lib/schemas';
import { authenticate, authorize, MANAGERS } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

const createBody = z.object({
  name: trimmed(2, 120),
  contactPerson: optionalText(120),
  phone: z.string().trim().min(5, 'Phone is required').max(30),
  email: z.string().trim().toLowerCase().email().optional().nullable().or(z.literal('').transform(() => null)),
  address: optionalText(250),
});
const updateBody = createBody.partial().extend({ isActive: z.boolean().optional() }).refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const suppliersRouter = Router();
suppliersRouter.use(authenticate, authorize(...MANAGERS));

suppliersRouter.get(
  '/',
  validate({ query: z.object({ active: z.enum(['true', 'false']).optional(), search: z.string().trim().max(100).optional() }) }),
  asyncHandler(async (req, res) => {
    const q = req.query as { active?: string; search?: string };
    const data = await prisma.supplier.findMany({
      where: {
        ...(q.active ? { isActive: q.active === 'true' } : {}),
        ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { contactPerson: { contains: q.search, mode: 'insensitive' } }] } : {}),
      },
      orderBy: { name: 'asc' },
    });
    res.json({ data });
  }),
);

suppliersRouter.post(
  '/',
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    res.status(201).json({ data: await prisma.supplier.create({ data: req.body }) });
  }),
);

suppliersRouter.patch(
  '/:id',
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    if (!(await prisma.supplier.findUnique({ where: { id: req.params.id } }))) throw notFound('Supplier');
    res.json({ data: await prisma.supplier.update({ where: { id: req.params.id }, data: req.body }) });
  }),
);
