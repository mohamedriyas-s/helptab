import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Role } from '@prisma/client';
import { map, Observable } from 'rxjs';

import { decryptOtp } from '../../modules/booking/utils/booking-otp.util';
import { extraChargeOwed } from '../../modules/booking/utils/booking-rules.util';

const CUSTOMER_ONLY_FIELDS = new Set([
  'startOtp',
  'startOtpAttempts',
  'completionOtp',
  'completionOtpAttempts',
]);

/**
 * Only the customer may see the start and completion codes. Many endpoints return a whole
 * booking, so the rule is applied here, to every response, instead of in each endpoint.
 */
@Injectable()
export class BookingOtpInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const isCustomer = context.switchToHttp().getRequest()?.user?.role === Role.CUSTOMER;
    return next.handle().pipe(map((data) => protectBookingOtps(data, isCustomer)));
  }
}

export function protectBookingOtps(value: unknown, isCustomer: boolean): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => protectBookingOtps(item, isCustomer));
  }
  if (!isPlainObject(value)) {
    return value;
  }

  const result: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (!CUSTOMER_ONLY_FIELDS.has(key)) {
      result[key] = protectBookingOtps(field, isCustomer);
    } else if (isCustomer) {
      result[key] = customerValue(key, field, value);
    }
  }
  return result;
}

function customerValue(key: string, field: unknown, booking: Record<string, unknown>) {
  if (key === 'completionOtp' && extraChargeOwed(booking) > 0) {
    return null; // Shown only after the extra charge is paid
  }
  return typeof field === 'string' ? decryptOtp(field) : field;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
