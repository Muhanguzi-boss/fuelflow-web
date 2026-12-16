import { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';
import { ZERO } from '../../lib/decimal';
import { addDays, localDateKey, startOfLocalDay } from '../../lib/time';
import type { AuthUser } from '../../middleware/auth';
import { saleDto, saleInclude } from '../sales/sales.service';
import { inventory } from '../tanks/tanks.service';

export async function summary(user: AuthUser) {
  const todayStart = startOfLocalDay();
  const isAttendant = user.role === 'ATTENDANT';
  const saleScope: Prisma.SaleWhereInput = isAttendant ? { shift: { attendantId: user.id } } : {};

  const [todayAgg, recentSales, recentNotifications, unreadNotifications] = await Promise.all([
    prisma.sale.aggregate({
      where: { ...saleScope, soldAt: { gte: todayStart } },
      _sum: { totalAmount: true, quantityLitres: true },
      _count: true,
    }),
    prisma.sale.findMany({ where: saleScope, include: saleInclude, orderBy: { soldAt: 'desc' }, take: isAttendant ? 5 : 8 }),
    prisma.notification.findMany({ where: { recipientUserId: user.id }, orderBy: { createdAt: 'desc' }, take: 5 }),
    prisma.notification.count({ where: { recipientUserId: user.id, isRead: false } }),
  ]);

  const common = {
    role: user.role,
    today: {
      revenue: todayAgg._sum.totalAmount ?? ZERO,
      litres: todayAgg._sum.quantityLitres ?? ZERO,
      salesCount: todayAgg._count,
    },
    recentSales: recentSales.map(saleDto),
    recentNotifications,
    unreadNotifications,
  };

  if (isAttendant) {
    const [activeShift, upcomingShifts] = await Promise.all([
      prisma.shift.findFirst({ where: { attendantId: user.id, status: 'ACTIVE' } }),
      prisma.shift.findMany({
        where: { attendantId: user.id, status: 'SCHEDULED' },
        orderBy: { scheduledStartAt: 'asc' },
        take: 5,
      }),
    ]);
    let shiftTotals = { litres: ZERO, amount: ZERO, count: 0 };
    if (activeShift) {
      const a = await prisma.sale.aggregate({
        where: { shiftId: activeShift.id },
        _sum: { totalAmount: true, quantityLitres: true },
        _count: true,
      });
      shiftTotals = { litres: a._sum.quantityLitres ?? ZERO, amount: a._sum.totalAmount ?? ZERO, count: a._count };
    }
    return { ...common, activeShift: activeShift && { ...activeShift, ...shiftTotals }, upcomingShifts };
  }

  const [inv, pumpGroups, activeShifts, recentDeliveries, closedAwaiting] = await Promise.all([
    inventory(),
    prisma.pump.groupBy({ by: ['status'], _count: true }),
    prisma.shift.findMany({
      where: { status: 'ACTIVE' },
      include: { attendant: { select: { id: true, fullName: true } } },
      orderBy: { startedAt: 'desc' },
    }),
    prisma.fuelDelivery.findMany({
      orderBy: { deliveredAt: 'desc' },
      take: 5,
      include: { supplier: { select: { name: true } }, tank: { select: { name: true } }, fuelType: { select: { name: true } } },
    }),
    prisma.shift.count({ where: { status: 'CLOSED' } }),
  ]);
  const pumpCount = (s: string) => pumpGroups.find((g) => g.status === s)?._count ?? 0;
  return {
    ...common,
    inventoryByFuelType: inv.byFuelType,
    lowStockTanks: inv.tanks.filter((t) => t.isActive && t.stockStatus !== 'NORMAL'),
    pumps: { active: pumpCount('ACTIVE'), outOfService: pumpCount('OUT_OF_SERVICE') },
    activeShifts,
    shiftsAwaitingReconciliation: closedAwaiting,
    recentDeliveries,
  };
}

/** Revenue + litres for each of the last 7 station-local days (zero-filled). */
export async function salesChart(user: AuthUser) {
  const days = 7;
  const start = addDays(startOfLocalDay(), -(days - 1));
  const scope = user.role === 'ATTENDANT' ? Prisma.sql`AND sh."attendantId" = ${user.id}::uuid` : Prisma.empty;
  const rows = await prisma.$queryRaw<{ day: string; revenue: Prisma.Decimal; litres: Prisma.Decimal; sales: bigint }[]>`
    SELECT to_char(s."soldAt" + (${env.APP_UTC_OFFSET_MINUTES}::int * interval '1 minute'), 'YYYY-MM-DD') AS day,
           SUM(s."totalAmount") AS revenue, SUM(s."quantityLitres") AS litres, COUNT(*) AS sales
      FROM "Sale" s JOIN "Shift" sh ON sh.id = s."shiftId"
     WHERE s."soldAt" >= ${start} ${scope}
     GROUP BY 1`;
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const key = localDateKey(addDays(start, i));
    const r = byDay.get(key);
    return { date: key, revenue: r ? r.revenue.toString() : '0', litres: r ? r.litres.toString() : '0', sales: r ? Number(r.sales) : 0 };
  });
}
