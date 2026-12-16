import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/asyncHandler';
import { idParams, trimmed } from '../../lib/schemas';
import { authenticate, authorize, MANAGERS } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import * as svc from './staff.service';

const role = z.enum(['OWNER', 'MANAGER', 'ATTENDANT']);
const password = z
  .string()
  .min(8, 'At least 8 characters')
  .max(100)
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Must contain letters and digits');
const username = trimmed(3, 40).toLowerCase().refine((v) => /^[a-z0-9._-]+$/.test(v), 'Letters, digits, . _ - only');

const createBody = z.object({
  fullName: trimmed(2, 100),
  username,
  email: z.string().trim().toLowerCase().email().max(200),
  password,
  role,
});
const updateBody = z
  .object({ fullName: trimmed(2, 100), username, email: z.string().trim().toLowerCase().email().max(200), role, isActive: z.boolean(), password })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  role: role.optional(),
  active: z.enum(['true', 'false']).optional(),
});

export const staffRouter = Router();
staffRouter.use(authenticate);

// Managers may list (restricted view, for shift assignment); only owners create / modify accounts.
staffRouter.get(
  '/',
  authorize(...MANAGERS),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    res.json({ data: await svc.listStaff(req.user!, req.query as never) });
  }),
);

staffRouter.post(
  '/',
  authorize('OWNER'),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    res.status(201).json({ data: await svc.createStaff(req.body) });
  }),
);

staffRouter.patch(
  '/:id',
  authorize('OWNER'),
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    res.json({ data: await svc.updateStaff(req.params.id, req.body) });
  }),
);
