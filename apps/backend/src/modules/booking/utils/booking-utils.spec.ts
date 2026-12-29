import { protectBookingOtps } from '../../../common/interceptors/booking-otp.interceptor';
import { decryptOtp, encryptOtp, isOtpExpired, otpExpiresAt, otpMatches } from './booking-otp.util';
import { slotsOverlap } from './booking-rules.util';

process.env.BOOKING_OTP_SECRET ??= 'test-secret';

describe('booking codes', () => {
  it('encrypts, reads back and compares codes', () => {
    const stored = encryptOtp('1234');

    expect(stored).not.toContain('1234');
    expect(decryptOtp(stored)).toBe('1234');
    expect(otpMatches(stored, ' 1234 ')).toBe(true);
    expect(otpMatches(stored, '1235')).toBe(false);
    expect(otpMatches(null, '')).toBe(false);
  });

  it('still accepts codes saved before encryption', () => {
    expect(otpMatches('9876', '9876')).toBe(true);
    expect(isOtpExpired(null)).toBe(false);
  });

  it('expires at the end of the day after the booked date in India', () => {
    const booked = new Date('2026-07-20T00:00:00Z');

    expect(otpExpiresAt(booked, new Date('2026-07-18T00:00:00Z')).toISOString()).toBe(
      '2026-07-21T18:30:00.000Z',
    );
    expect(otpExpiresAt(booked, new Date('2026-07-25T10:00:00Z')).toISOString()).toBe(
      '2026-07-26T10:00:00.000Z',
    );
  });

  it('shows codes only to customers, and the completion code only after payment', () => {
    const booking = {
      startOtp: encryptOtp('1234'),
      completionOtp: encryptOtp('5678'),
      finalAdditionalAmount: 200,
      extraChargePaidAt: null as Date | null,
    };

    expect(protectBookingOtps({ job: [booking] }, false)).toEqual({
      job: [{ finalAdditionalAmount: 200, extraChargePaidAt: null }],
    });
    expect(protectBookingOtps(booking, true)).toMatchObject({
      startOtp: '1234',
      completionOtp: null,
    });
    booking.extraChargePaidAt = new Date();
    expect(protectBookingOtps(booking, true)).toMatchObject({ completionOtp: '5678' });
  });
});

describe('slotsOverlap', () => {
  it('finds overlapping times', () => {
    expect(slotsOverlap('10:00-12:00', '11:00-13:00')).toBe(true);
    expect(slotsOverlap('10:00-12:00', '12:00-14:00')).toBe(false);
    expect(slotsOverlap('Morning', 'Morning')).toBe(true);
  });
});
