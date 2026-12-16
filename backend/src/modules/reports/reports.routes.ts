import { Router } from 'express';
import { asyncHandler } from '../../lib/asyncHandler';
import { authenticate, authorize, MANAGERS } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { listQuery as salesQuery } from '../sales/sales.schema';
import { listQuery as deliveriesQuery } from '../deliveries/deliveries.schema';
import { listQuery as shiftsQuery } from '../shifts/shifts.schema';
import * as svc from './reports.service';

// Reports expose station-wide data, so they are restricted to owners and managers.
// Attendants get their own history through /api/sales, which is scoped to their user id.
export const reportsRouter = Router();
reportsRouter.use(authenticate, authorize(...MANAGERS));

const unpaged = (schema: typeof salesQuery) => schema.omit({ page: true, pageSize: true });

reportsRouter.get('/sales', validate({ query: salesQuery }), asyncHandler(async (req, res) => void res.json(await svc.salesReport(req.user!, req.query as never))));
reportsRouter.get(
  '/sales/summary',
  validate({ query: unpaged(salesQuery) }),
  asyncHandler(async (req, res) => void res.json({ data: await svc.salesSummary(req.user!, req.query as never) })),
);
reportsRouter.get(
  '/sales/export',
  validate({ query: unpaged(salesQuery) }),
  asyncHandler(async (req, res) => {
    const csv = await svc.salesCsv(req.user!, req.query as never);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="fuelflow-sales-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('﻿' + csv);
  }),
);
reportsRouter.get('/inventory', asyncHandler(async (_req, res) => void res.json({ data: await svc.inventoryReport() })));
reportsRouter.get('/deliveries', validate({ query: deliveriesQuery }), asyncHandler(async (req, res) => void res.json(await svc.deliveriesReport(req.query as never))));
reportsRouter.get('/shifts', validate({ query: shiftsQuery }), asyncHandler(async (req, res) => void res.json(await svc.shiftsReport(req.user!, req.query as never))));

