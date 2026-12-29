import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BookingStatus, Role } from '@prisma/client';

import { NotificationService } from '../../notification/services/notification.service';
import { BookingStateMachineService } from '../lifecycle/booking-state-machine.service';
import { BookingRepository } from '../repositories/booking.repository';
import { encryptOtp } from '../utils/booking-otp.util';
import { BookingLifecycleService } from './booking-lifecycle.service';
import { BookingQueryCacheService } from './booking-query-cache.service';

process.env.BOOKING_OTP_SECRET ??= 'test-secret';

describe('BookingLifecycleService', () => {
  let service: BookingLifecycleService;
  let repository: jest.Mocked<BookingRepository>;
  let queryCacheService: jest.Mocked<BookingQueryCacheService>;

  const booking = {
    id: 'booking-uuid-1',
    status: BookingStatus.ASSIGNED,
    customerId: 'customer-uuid-1',
    technicianId: 'technician-uuid-1',
    cancelledAt: null,
    completedAt: null,
    failedAt: null,
    customer: { userId: 'customer-user-uuid-1' },
    technician: { userId: 'technician-user-uuid-1' },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingLifecycleService,
        BookingStateMachineService,
        {
          provide: BookingRepository,
          useValue: {
            findByIdForLifecycle: jest.fn(),
            updateLifecycleStatus: jest.fn(),
            createTimelineEntry: jest.fn(),
            createAuditLog: jest.fn(),
            findById: jest.fn(),
            recordCashPayment: jest.fn(),
            transaction: jest.fn((fn) => fn({})),
          },
        },
        {
          provide: BookingQueryCacheService,
          useValue: {
            invalidate: jest.fn(),
          },
        },
        {
          provide: NotificationService,
          useValue: {
            sendPushNotification: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    service = module.get(BookingLifecycleService);
    repository = module.get(BookingRepository);
    queryCacheService = module.get(BookingQueryCacheService);
  });

  describe('codes and extra charge', () => {
    const actor = {
      userId: 'technician-user-uuid-1',
      phone: '+919876543210',
      role: Role.TECHNICIAN,
    };
    const waiting = {
      ...booking,
      status: BookingStatus.AWAITING_COMPLETION_VERIFICATION,
      completionOtp: encryptOtp('4321'),
      completionOtpAttempts: 0,
      completionOtpExpiresAt: null,
      finalAdditionalAmount: 200,
      extraChargePaymentMethod: 'ONLINE',
      extraChargePaidAt: null,
      payments: [],
    };
    const complete = { status: BookingStatus.COMPLETED, otp: '4321' };

    beforeEach(() => {
      repository.updateLifecycleStatus.mockImplementation(
        async (_tx: any, _id: any, dto: any) => ({ ...waiting, status: dto.status }) as any,
      );
    });

    it('moves an unpaid job to PENDING_COLLECTION instead of COMPLETED', async () => {
      repository.findByIdForLifecycle.mockResolvedValue(waiting as any);

      const result = await service.transition(booking.id, actor, complete);

      expect(result.booking.status).toBe(BookingStatus.PENDING_COLLECTION);
    });

    it('does not close a PENDING_COLLECTION job that is still unpaid', async () => {
      repository.findByIdForLifecycle.mockResolvedValue({
        ...waiting,
        status: BookingStatus.PENDING_COLLECTION,
      } as any);

      await expect(service.transition(booking.id, actor, complete)).rejects.toThrow('unpaid');
      expect(repository.updateLifecycleStatus).not.toHaveBeenCalled();
    });

    it('completes a cash job and records the cash payment', async () => {
      repository.findByIdForLifecycle.mockResolvedValue({
        ...waiting,
        extraChargePaymentMethod: 'CASH',
        extraChargePaidAt: new Date(),
      } as any);

      const result = await service.transition(booking.id, actor, complete);

      expect(result.booking.status).toBe(BookingStatus.COMPLETED);
      expect(repository.recordCashPayment).toHaveBeenCalledWith({}, booking.id, 200);
    });

    it('refuses an expired code', async () => {
      repository.findByIdForLifecycle.mockResolvedValue({
        ...waiting,
        extraChargePaidAt: new Date(),
        completionOtpExpiresAt: new Date(Date.now() - 1000),
      } as any);

      await expect(service.transition(booking.id, actor, complete)).rejects.toThrow('expired');
    });

    it('answers a repeated correct code with success', async () => {
      const started = {
        ...booking,
        status: BookingStatus.IN_PROGRESS,
        startOtp: encryptOtp('1234'),
      };
      repository.findByIdForLifecycle.mockResolvedValue(started as any);
      repository.findById.mockResolvedValue(started as any);

      const result = await service.transition(booking.id, actor, {
        status: BookingStatus.IN_PROGRESS,
        otp: '1234',
      });

      expect(result.booking.status).toBe(BookingStatus.IN_PROGRESS);
      expect(repository.updateLifecycleStatus).not.toHaveBeenCalled();
    });
  });

  it('updates status, writes timeline, and writes audit log in one transaction', async () => {
    repository.findByIdForLifecycle.mockResolvedValue(booking as any);
    repository.updateLifecycleStatus.mockResolvedValue({
      ...booking,
      status: BookingStatus.ACCEPTED,
    } as any);

    const result = await service.transition(
      booking.id,
      {
        userId: 'technician-user-uuid-1',
        phone: '+919876543210',
        role: Role.TECHNICIAN,
      },
      { status: BookingStatus.ACCEPTED, note: 'Accepted' },
    );

    expect(result.transition).toEqual(
      expect.objectContaining({
        from: BookingStatus.ASSIGNED,
        to: BookingStatus.ACCEPTED,
      }),
    );
    expect(repository.transaction).toHaveBeenCalled();
    expect(repository.updateLifecycleStatus).toHaveBeenCalledWith(
      {},
      booking.id,
      expect.objectContaining({ status: BookingStatus.ACCEPTED }),
      'technician-user-uuid-1',
      'TECHNICIAN',
    );
    expect(repository.createTimelineEntry).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        bookingId: booking.id,
        status: BookingStatus.ACCEPTED,
        changedByUserId: 'technician-user-uuid-1',
        note: 'Accepted',
      }),
    );
    expect(repository.createAuditLog).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        userId: 'technician-user-uuid-1',
        entityId: booking.id,
      }),
    );
    expect(queryCacheService.invalidate).toHaveBeenCalled();
  });

  it('throws when booking is missing', async () => {
    repository.findByIdForLifecycle.mockResolvedValue(null);

    await expect(
      service.transition(
        'missing',
        { userId: 'admin-uuid-1', phone: '+919876543210', role: Role.ADMIN },
        { status: BookingStatus.CANCELLED, cancelReason: 'Duplicate booking' },
      ),
    ).rejects.toThrow(NotFoundException);
  });
});
