import bcrypt from 'bcryptjs';
import { prisma } from '../../db/prisma';
import { forbidden, unauthorized } from '../../lib/errors';
import { signToken } from '../../middleware/auth';

export const publicUserSelect = {
  id: true,
  fullName: true,
  username: true,
  email: true,
  role: true,
  isActive: true,
  createdAt: true,
} as const;

// Compared against when the account does not exist so response time doesn't reveal valid usernames.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export async function login(identifier: string, password: string) {
  const id = identifier.trim().toLowerCase();
  const user = await prisma.user.findFirst({ where: { OR: [{ username: id }, { email: id }] } });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw unauthorized('Invalid username/email or password');
  if (!user.isActive) throw forbidden('This account has been deactivated. Contact the station owner.');
  return {
    token: signToken(user),
    user: {
      id: user.id,
      fullName: user.fullName,
      username: user.username,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      createdAt: user.createdAt,
    },
  };
}

/** Bumping tokenVersion invalidates every JWT issued to this user (real server-side logout). */
export async function logout(userId: string) {
  await prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } });
}

export const me = (userId: string) => prisma.user.findUniqueOrThrow({ where: { id: userId }, select: publicUserSelect });
