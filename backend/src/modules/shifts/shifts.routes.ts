import { Router } from 'express';
import { idParams } from '../../lib/schemas';
import { authenticate, authorize, MANAGERS } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import * as c from './shifts.controller';
import { createBody, endBody, listQuery, reconcileBody, startBody } from './shifts.schema';

export const shiftsRouter = Router();
shiftsRouter.use(authenticate);

shiftsRouter.get('/', validate({ query: listQuery }), c.list); // attendants: own shifts only (service-enforced)
shiftsRouter.post('/', authorize(...MANAGERS), validate({ body: createBody }), c.create);
shiftsRouter.get('/current', authorize('ATTENDANT'), c.current);
shiftsRouter.get('/:id', validate({ params: idParams }), c.get);
shiftsRouter.post('/:id/start', authorize('ATTENDANT'), validate({ params: idParams, body: startBody }), c.start);
shiftsRouter.post('/:id/end', authorize('ATTENDANT'), validate({ params: idParams, body: endBody }), c.end);
shiftsRouter.post('/:id/reconcile', authorize(...MANAGERS), validate({ params: idParams, body: reconcileBody }), c.reconcile);
shiftsRouter.post('/:id/cancel', authorize(...MANAGERS), validate({ params: idParams }), c.cancel);
