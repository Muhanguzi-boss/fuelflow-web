import { asyncHandler } from '../../lib/asyncHandler';
import * as svc from './notifications.service';

export const list = asyncHandler(async (req, res) => {
  res.json(await svc.listNotifications(req.user!.id, req.query as never));
});

export const count = asyncHandler(async (req, res) => {
  res.json({ data: { count: await svc.unreadCount(req.user!.id) } });
});

export const read = asyncHandler(async (req, res) => {
  res.json({ data: await svc.markRead(req.user!.id, req.params.id) });
});

export const readAll = asyncHandler(async (req, res) => {
  res.json({ data: await svc.markAllRead(req.user!.id) });
});
