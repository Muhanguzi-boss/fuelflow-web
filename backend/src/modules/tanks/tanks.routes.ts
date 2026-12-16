import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler';
import { decimalString, idParams, uuid, trimmed } from '../../lib/schemas';
import { authenticate, authorize, MANAGERS } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import * as svc from './tanks.service';

const createBody = z.object({
  name: trimmed(2, 60),
  fuelTypeId: uuid,
  capacityLitres: decimalString({ max: 1e8, maxDecimals: 3 }),
  currentQuantityLitres: decimalString({ allowZero: true, max: 1e8, maxDecimals: 3 }),
  lowStockThresholdLitres: decimalString({ allowZero: true, max: 1e8, maxDecimals: 3 }),
});
const updateBody = z
  .object({
    name: trimmed(2, 60),
    capacityLitres: decimalString({ max: 1e8, maxDecimals: 3 }),
    lowStockThresholdLitres: decimalString({ allowZero: true, max: 1e8, maxDecimals: 3 }),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const tanksRouter = Router();
tanksRouter.use(authenticate, authorize(...MANAGERS));

tanksRouter.get('/', asyncHandler(async (_req, res) => void res.json({ data: await svc.listTanks() })));
tanksRouter.post(
  '/',
  validate({ body: createBody }),
  asyncHandler(async (req, res) => void res.status(201).json({ data: await svc.createTank(req.body) })),
);
tanksRouter.get('/:id', validate({ params: idParams }), asyncHandler(async (req, res) => void res.json({ data: await svc.getTank(req.params.id) })));
tanksRouter.get(
  '/:id/history',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => void res.json({ data: await svc.tankHistory(req.params.id) })),
);
tanksRouter.patch(
  '/:id',
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => void res.json({ data: await svc.updateTank(req.params.id, req.body) })),
);

export const inventoryRouter = Router();
inventoryRouter.use(authenticate, authorize(...MANAGERS));
inventoryRouter.get('/', asyncHandler(async (_req, res) => void res.json({ data: await svc.inventory() })));
