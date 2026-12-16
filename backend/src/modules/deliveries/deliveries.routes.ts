import { Router } from 'express';
import { idParams } from '../../lib/schemas';
import { authenticate, authorize, MANAGERS } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import * as c from './deliveries.controller';
import { createBody, listQuery } from './deliveries.schema';

export const deliveriesRouter = Router();
deliveriesRouter.use(authenticate, authorize(...MANAGERS));
deliveriesRouter.get('/', validate({ query: listQuery }), c.list);
deliveriesRouter.post('/', validate({ body: createBody }), c.create);
deliveriesRouter.get('/:id', validate({ params: idParams }), c.get);
