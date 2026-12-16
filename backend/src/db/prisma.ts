import { PrismaClient, Prisma } from '@prisma/client';
import '../config/env';

// Row-lock contention (e.g. many simultaneous sales on one tank) can make transactions queue; give them room before failing.
export const prisma = new PrismaClient({ transactionOptions: { maxWait: 15_000, timeout: 20_000 } });

/** Prisma client or an interactive-transaction client. */
export type Db = PrismaClient | Prisma.TransactionClient;
