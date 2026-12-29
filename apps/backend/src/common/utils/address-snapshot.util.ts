import { Address, BookingStatus, Prisma } from '@prisma/client';

const LOCATION_FIELDS = [
  'line1',
  'line2',
  'landmark',
  'city',
  'state',
  'pincode',
  'latitude',
  'longitude',
] as const;

/**
 * A booking must keep the address it was made with. Before a saved address changes, its old
 * version is stored as a deleted (hidden) address and the existing bookings are linked to it.
 */
export async function keepAddressForBookings(
  tx: Prisma.TransactionClient,
  address: Address,
  changes: object,
): Promise<void> {
  const next = changes as Partial<Record<(typeof LOCATION_FIELDS)[number], unknown>>;
  const isChanged = LOCATION_FIELDS.some(
    (field) =>
      next[field] !== undefined && String(next[field] ?? '') !== String(address[field] ?? ''),
  );
  if (!isChanged) return;

  // A draft is not booked yet, so it follows the new address
  const where = { addressId: address.id, status: { not: BookingStatus.DRAFT } };
  if ((await tx.booking.count({ where })) === 0) return;

  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...old } = address;
  const copy = await tx.address.create({
    data: { ...old, isDefault: false, deletedAt: new Date() },
  });
  await tx.booking.updateMany({ where, data: { addressId: copy.id } });
}
