import type { NotificationType, Prisma, Role } from '@prisma/client';
import { prisma, type Db } from '../../db/prisma';
import { notFound } from '../../lib/errors';
import { pageArgs, pageMeta, type Pagination } from '../../lib/pagination';

export interface NotificationInput {
  title: string;
  message: string;
  type: NotificationType;
  relatedEntityType?: string;
  relatedEntityId?: string;
}

/** Notify specific users. Pass the transaction client so the notification commits with the business operation. */
export async function notifyUsers(db: Db, userIds: string[], input: NotificationInput) {
  const unique = [...new Set(userIds)];
  if (!unique.length) return;
  await db.notification.createMany({
    data: unique.map((recipientUserId) => ({ recipientUserId, ...input })),
  });
}

/** Notify every active user holding one of the roles (optionally excluding some user ids). */
export async function notifyRoles(db: Db, roles: Role[], input: NotificationInput, excludeUserIds: string[] = []) {
  const users = await db.user.findMany({
    where: { role: { in: roles }, isActive: true, id: { notIn: excludeUserIds } },
    select: { id: true },
  });
  await notifyUsers(db, users.map((u) => u.id), input);
}

export interface NotificationQuery extends Pagination {
  read: 'all' | 'read' | 'unread';
  type?: NotificationType;
}

export async function listNotifications(userId: string, q: NotificationQuery) {
  const where: Prisma.NotificationWhereInput = {
    recipientUserId: userId,
    ...(q.read === 'read' ? { isRead: true } : q.read === 'unread' ? { isRead: false } : {}),
    ...(q.type ? { type: q.type } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    prisma.notification.count({ where }),
  ]);
  return { data: rows, meta: pageMeta(q, total) };
}

export const unreadCount = (userId: string) => prisma.notification.count({ where: { recipientUserId: userId, isRead: false } });

export async function markRead(userId: string, id: string) {
  // Ownership is part of the WHERE clause: other users' ids behave exactly like missing ids.
  const found = await prisma.notification.findFirst({ where: { id, recipientUserId: userId } });
  if (!found) throw notFound('Notification');
  if (found.isRead) return found;
  return prisma.notification.update({ where: { id }, data: { isRead: true, readAt: new Date() } });
}

export async function markAllRead(userId: string) {
  const r = await prisma.notification.updateMany({
    where: { recipientUserId: userId, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  return { updated: r.count };
}
