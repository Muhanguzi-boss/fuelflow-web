import { Prisma } from '@prisma/client';

/**
 * All monetary / quantity arithmetic uses Prisma.Decimal (decimal.js), never JS floats.
 * Rounding policy: amounts in RWF are rounded HALF_UP to whole francs; litres keep 3 decimals.
 */
export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const ZERO = new Prisma.Decimal(0);
const ROUND_HALF_UP = 4;

export const roundMoney = (v: Prisma.Decimal) => v.toDecimalPlaces(0, ROUND_HALF_UP);
export const roundLitres = (v: Prisma.Decimal) => v.toDecimalPlaces(3, ROUND_HALF_UP);

/** totalAmount = quantity x unit price, rounded to whole RWF. */
export const lineTotal = (qty: Prisma.Decimal.Value, unitPrice: Prisma.Decimal.Value) => roundMoney(D(qty).mul(D(unitPrice)));
