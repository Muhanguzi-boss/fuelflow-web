import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authRouter } from './modules/auth/auth.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import { deliveriesRouter } from './modules/deliveries/deliveries.routes';
import { fuelTypesRouter } from './modules/fuel-types/fuel-types';
import { notificationsRouter } from './modules/notifications/notifications.routes';
import { pumpsRouter } from './modules/pumps/pumps';
import { reportsRouter } from './modules/reports/reports.routes';
import { salesRouter } from './modules/sales/sales.routes';
import { shiftsRouter } from './modules/shifts/shifts.routes';
import { staffRouter } from './modules/staff/staff.routes';
import { suppliersRouter } from './modules/suppliers/suppliers';
import { inventoryRouter, tanksRouter } from './modules/tanks/tanks.routes';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: env.FRONTEND_ORIGIN, exposedHeaders: ['Content-Disposition'] }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => void res.json({ status: 'ok' }));

  app.use('/api/auth', authRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/fuel-types', fuelTypesRouter);
  app.use('/api/tanks', tanksRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/pumps', pumpsRouter);
  app.use('/api/suppliers', suppliersRouter);
  app.use('/api/deliveries', deliveriesRouter);
  app.use('/api/sales', salesRouter);
  app.use('/api/staff', staffRouter);
  app.use('/api/shifts', shiftsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/reports', reportsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
