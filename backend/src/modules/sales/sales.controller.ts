import { asyncHandler } from '../../lib/asyncHandler';
import * as svc from './sales.service';

export const create = asyncHandler(async (req, res) => {
  const { sale, replayed } = await svc.createSale(req.user!, req.body);
  // A retried request with the same idempotency key returns the original sale with 200 instead of creating a new one.
  res.status(replayed ? 200 : 201).json({ data: sale, replayed });
});

export const list = asyncHandler(async (req, res) => {
  res.json(await svc.listSales(req.user!, req.query as never));
});

export const get = asyncHandler(async (req, res) => {
  res.json({ data: await svc.getSale(req.user!, req.params.id) });
});
