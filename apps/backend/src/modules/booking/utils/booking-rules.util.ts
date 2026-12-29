import { BookingStatus, PaymentType } from '@prisma/client';

/** The technician is busy with these jobs. In PENDING_COLLECTION the technician has already left. */
export const TECHNICIAN_BUSY_STATUSES: BookingStatus[] = [
  BookingStatus.ASSIGNED,
  BookingStatus.ACCEPTED,
  BookingStatus.EN_ROUTE,
  BookingStatus.ARRIVED,
  BookingStatus.IN_PROGRESS,
  BookingStatus.PRICE_REVISION_PENDING,
  BookingStatus.AWAITING_COMPLETION_VERIFICATION,
];

function parseSlot(slot: string): [number, number] | null {
  const match = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(slot.trim());
  if (!match) return null;
  const [, startHour, startMinute, endHour, endMinute] = match.map(Number);
  return [startHour * 60 + startMinute, endHour * 60 + endMinute];
}

/** True when two "HH:MM-HH:MM" slots of the same day overlap. */
export function slotsOverlap(a: string, b: string): boolean {
  const first = parseSlot(a);
  const second = parseSlot(b);
  if (!first || !second) return a === b;
  return first[0] < second[1] && second[0] < first[1];
}

/** The part of the final extra charge that is still unpaid, in rupees. */
export function extraChargeOwed(booking: {
  finalAdditionalAmount?: unknown;
  extraChargePaidAt?: unknown;
}): number {
  return booking.extraChargePaidAt ? 0 : Math.max(0, Number(booking.finalAdditionalAmount ?? 0));
}

export function formatRupees(amount: unknown): string {
  const value = Number(amount ?? 0);
  return Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2);
}

/**
 * A booking can have two payments: the booking itself and the extra charge.
 * `payment` stays the booking payment, so existing apps keep working.
 */
export function withPayments<T extends { payments?: Array<{ type: PaymentType }> }>(
  booking: T,
): Omit<T, 'payments'> & {
  payment: NonNullable<T['payments']>[number] | null;
  additionalPayment: NonNullable<T['payments']>[number] | null;
} {
  const { payments = [], ...rest } = booking;
  const byType = (type: PaymentType) => payments.find((payment) => payment.type === type) ?? null;
  return {
    ...rest,
    payment: byType(PaymentType.BOOKING),
    additionalPayment: byType(PaymentType.ADDITIONAL),
  };
}
