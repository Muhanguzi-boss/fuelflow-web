import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { notFound, unprocessable } from '../../lib/errors';
import { idParams, uuid } from '../../lib/schemas';
import { authenticate, authorize, MANAGERS } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const createBody = z.object({
  pumpNumber: z.coerce.number().int().min(1).max(999),
  tankId: uuid,
  status: z.enum(['ACTIVE', 'OUT_OF_SERVICE']).default('ACTIVE'),
});
const updateBody = z
  .object({ pumpNumber: z.coerce.number().int().min(1).max(999), tankId: uuid, status: z.enum(['ACTIVE', 'OUT_OF_SERVICE']) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const include = {
  tank: { select: { id: true, name: true, currentQuantityLitres: true, isActive: true } },
  fuelType: { select: { id: true, name: true, code: true, currentUnitPrice: true, isActive: true } },
} as const;

/** Attendants get what they need to run a sale (availability), not tank administration data. */
function dto(p: Awaited<ReturnType<typeof findAll>>[number], full: boolean) {
  const { tank, ...rest } = p;
  const base = { ...rest, availableLitres: tank.isActive ? tank.currentQuantityLitres : 0, tankName: tank.name };
  return full ? { ...base, tank } : base;
}

const findAll = () => prisma.pump.findMany({ include, orderBy: { pumpNumber: 'asc' } });

/** The pump's fuel type always mirrors its tank; the client never supplies it. */
async function resolveTank(tankId: string) {
  const tank = await prisma.fuelTank.findUnique({ where: { id: tankId } });
  if (!tank || !tank.isActive) throw unprocessable('Tank does not exist or is inactive', 'INVALID_TANK');
  return tank;
}

export const pumpsRouter = Router();
pumpsRouter.use(authenticate);

pumpsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const full = req.user!.role !== 'ATTENDANT';
    res.json({ data: (await findAll()).map((p) => dto(p, full)) });
  }),
);

pumpsRouter.post(
  '/',
  authorize(...MANAGERS),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const tank = await resolveTank(req.body.tankId);
    const created = await prisma.pump.create({ data: { ...req.body, fuelTypeId: tank.fuelTypeId }, include });
    res.status(201).json({ data: dto(created, true) });
  }),
);

pumpsRouter.patch(
  '/:id',
  authorize(...MANAGERS),
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    if (!(await prisma.pump.findUnique({ where: { id: req.params.id } }))) throw notFound('Pump');
    const data: Record<string, unknown> = { ...req.body };
    if (req.body.tankId) data.fuelTypeId = (await resolveTank(req.body.tankId)).fuelTypeId;
    const updated = await prisma.pump.update({ where: { id: req.params.id }, data, include });
    res.json({ data: dto(updated, true) });
  }),
);
