import { Router } from 'express';
import { asyncHandler } from '../../lib/asyncHandler';
import { authenticate } from '../../middleware/auth';
import * as svc from './dashboard.service';

// Role-specific scoping happens inside the service (attendants only ever see their own figures).
export const dashboardRouter = Router();
dashboardRouter.use(authenticate);
dashboardRouter.get('/summary', asyncHandler(async (req, res) => void res.json({ data: await svc.summary(req.user!) })));
dashboardRouter.get('/sales-chart', asyncHandler(async (req, res) => void res.json({ data: await svc.salesChart(req.user!) })));
