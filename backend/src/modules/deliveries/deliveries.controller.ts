import { asyncHandler } from '../../lib/asyncHandler';
import * as svc from './deliveries.service';

export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ data: await svc.createDelivery(req.user!.id, req.body) });
});

export const list = asyncHandler(async (req, res) => {
  res.json(await svc.listDeliveries(req.query as never));
});

export const get = asyncHandler(async (req, res) => {
  res.json({ data: await svc.getDelivery(req.params.id) });
});
