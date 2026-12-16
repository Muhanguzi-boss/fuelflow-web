import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { idParams } from '../../lib/schemas';
import * as c from './notifications.controller';
import { listQuery } from './notifications.schema';

// Every route is scoped to the authenticated user: there is no way to address another user's notifications.
export const notificationsRouter = Router();
notificationsRouter.use(authenticate);
notificationsRouter.get('/', validate({ query: listQuery }), c.list);
notificationsRouter.get('/unread-count', c.count);
notificationsRouter.patch('/read-all', c.readAll);
notificationsRouter.patch('/:id/read', validate({ params: idParams }), c.read);
