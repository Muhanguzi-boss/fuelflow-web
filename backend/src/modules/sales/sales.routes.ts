import { Router } from 'express';
import { idParams } from '../../lib/schemas';
import { authenticate, authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import * as c from './sales.controller';
import { createBody, listQuery } from './sales.schema';

export const salesRouter = Router();
salesRouter.use(authenticate);
salesRouter.get('/', validate({ query: listQuery }), c.list);
// Only attendants sell fuel, and only against their own active shift (enforced again in the service).
salesRouter.post('/', authorize('ATTENDANT'), validate({ body: createBody }), c.create);
salesRouter.get('/:id', validate({ params: idParams }), c.get);
