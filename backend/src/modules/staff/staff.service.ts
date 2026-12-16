import bcrypt from 'bcryptjs';
import type { Prisma, Role } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';
import { conflict, notFound, unprocessable } from '../../lib/errors';
import { publicUserSelect } from '../auth/auth.service';
import type { AuthUser } from '../../middleware/auth';

/**
 * Owners see everyone. Managers only get the minimum needed to assign shifts:
 * active attendants, with no email / role administration data.
 */
export async function listStaff(user: AuthUser, q: { search?: string; role?: Role; active?: 'true' | 'false' }) {
  if (user.role === 'MANAGER') {
    return prisma.user.findMany({
      where: { role: 'ATTENDANT', isActive: true },
      select: { id: true, fullName: true, username: true, role: true },
      orderBy: { fullName: 'asc' },
    });
  }
  const where: Prisma.UserWhereInput = {
    ...(q.role ? { role: q.role } : {}),
    ...(q.active ? { isActive: q.active === 'true' } : {}),
    ...(q.search
      ? {
          OR: [
            { fullName: { contains: q.search, mode: 'insensitive' } },
            { username: { contains: q.search, mode: 'insensitive' } },
            { email: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  return prisma.user.findMany({ where, select: publicUserSelect, orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }] });
}

export async function createStaff(input: { fullName: string; username: string; email: string; password: string; role: Role }) {
  const { password, ...rest } = input;
  return prisma.user.create({
    data: { ...rest, passwordHash: await bcrypt.hash(password, env.BCRYPT_ROUNDS) },
    select: publicUserSelect,
  });
}

interface UpdateStaff {
  fullName?: string;
  username?: string;
  email?: string;
  role?: Role;
  isActive?: boolean;
  password?: string;
}

export async function updateStaff(id: string, input: UpdateStaff) {
  return prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { id } });
    if (!target) throw notFound('Staff member');

    const losesOwner = target.role === 'OWNER' && target.isActive && (input.isActive === false || (input.role && input.role !== 'OWNER'));
    if (losesOwner) {
      // Lock all active owner rows so two concurrent demotions cannot both succeed.
      const owners = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE role = 'OWNER' AND "isActive" = true FOR UPDATE`;
      if (owners.length <= 1) {
        throw conflict('The system must keep at least one active owner account', 'LAST_OWNER');
      }
    }

    const { password, ...rest } = input;
    const data: Prisma.UserUpdateInput = { ...rest };
    // Deactivation, role change and password reset all end the user's existing sessions.
    if (password || input.isActive === false || (input.role && input.role !== target.role)) data.tokenVersion = { increment: 1 };
    if (password) data.passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);
    if (input.isActive === false) {
      const active = await tx.shift.count({ where: { attendantId: id, status: 'ACTIVE' } });
      if (active > 0) throw unprocessable('This attendant has an active shift. Ask them to end it before deactivating the account.', 'ACTIVE_SHIFT');
    }
    return tx.user.update({ where: { id }, data, select: publicUserSelect });
  });
}
