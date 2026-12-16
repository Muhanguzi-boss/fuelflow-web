import { asyncHandler } from '../../lib/asyncHandler';
import * as svc from './shifts.service';

export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ data: await svc.createShift(req.user!, req.body) });
});
export const list = asyncHandler(async (req, res) => {
  res.json(await svc.listShifts(req.user!, req.query as never));
});
export const current = asyncHandler(async (req, res) => {
  res.json({ data: await svc.currentShift(req.user!) });
});
export const get = asyncHandler(async (req, res) => {
  res.json({ data: await svc.getShift(req.user!, req.params.id) });
});
export const start = asyncHandler(async (req, res) => {
  res.json({ data: await svc.startShift(req.user!, req.params.id, req.body.openingMeterReading) });
});
export const end = asyncHandler(async (req, res) => {
  res.json({ data: await svc.endShift(req.user!, req.params.id, req.body.closingMeterReading) });
});
export const reconcile = asyncHandler(async (req, res) => {
  res.json({ data: await svc.reconcileShift(req.user!, req.params.id, req.body.note) });
});
export const cancel = asyncHandler(async (req, res) => {
  res.json({ data: await svc.cancelShift(req.params.id) });
});
