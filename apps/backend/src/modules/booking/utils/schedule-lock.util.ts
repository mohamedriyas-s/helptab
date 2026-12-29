import { Prisma } from '@prisma/client';

/**
 * Lets only one transaction at a time give out jobs for a day. The lock is released
 * automatically when the transaction ends.
 */
export async function lockScheduleDay(tx: Prisma.TransactionClient, day: Date): Promise<void> {
  const key = `booking-schedule:${day.toISOString().slice(0, 10)}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
