import { ErrorCodes } from '@fixhub/shared';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { BookingStatus, NotificationType, PaymentType, Role } from '@prisma/client';

import { AuthenticatedUser } from '../../../common/interfaces/auth.interface';
import {
  AdminNotificationService,
  AdminNotifType,
} from '../../admin/services/admin-notification.service';
import { NotificationService } from '../../notification/services/notification.service';
import { TrackingGateway } from '../../tracking/tracking.gateway';
import { UpdateBookingStatusDto } from '../dto';
import { BookingStateMachineService } from '../lifecycle/booking-state-machine.service';
import { BookingRepository } from '../repositories/booking.repository';
import { otpMatches } from '../utils/booking-otp.util';
import { extraChargeOwed, formatRupees } from '../utils/booking-rules.util';
import { BookingQueryCacheService } from './booking-query-cache.service';

/** Maps a booking status transition to the notification to fire. */
interface TransitionNotification {
  /** userId to notify */
  recipientUserId: string;
  title: string;
  body: string;
  type: NotificationType;
  payload?: Record<string, unknown>;
}

@Injectable()
export class BookingLifecycleService {
  private readonly logger = new Logger(BookingLifecycleService.name);

  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly stateMachine: BookingStateMachineService,
    private readonly bookingQueryCacheService: BookingQueryCacheService,
    private readonly notificationService: NotificationService,
    @Optional() private readonly trackingGateway: TrackingGateway,
    @Optional() private readonly adminNotifService?: AdminNotificationService,
  ) {}

  async transition(bookingId: string, actor: AuthenticatedUser, dto: UpdateBookingStatusDto) {
    const booking = await this.bookingRepository.findByIdForLifecycle(bookingId);

    if (!booking) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    if (this.isRepeatedOtpStep(booking, actor, dto)) {
      // The first request worked, but its answer did not reach the app
      return {
        booking: (await this.bookingRepository.findById(bookingId))!,
        transition: {
          from: booking.status,
          to: booking.status,
          allowedNextStatuses: this.stateMachine.getAllowedTransitions(booking.status),
        },
      };
    }

    let transition;
    try {
      transition = this.stateMachine.validate({
        booking,
        actor,
        dto,
      });
    } catch (err: any) {
      if (
        actor.role === Role.TECHNICIAN &&
        err?.response?.errorCode === ErrorCodes.BOOKING_OTP_INVALID
      ) {
        if (dto.status === BookingStatus.IN_PROGRESS) {
          await this.bookingRepository.incrementStartOtpAttempts(bookingId);
        } else if (dto.status === BookingStatus.COMPLETED) {
          await this.bookingRepository.incrementCompletionOtpAttempts(bookingId);
        }
      }
      throw err;
    }

    // A job is never completed while the customer still owes the extra charge
    const owed = extraChargeOwed(booking);
    if (dto.status === BookingStatus.COMPLETED && owed > 0) {
      if (booking.status !== BookingStatus.AWAITING_COMPLETION_VERIFICATION) {
        throw new BadRequestException({
          message: `₹${formatRupees(owed)} is still unpaid. Collect it before closing the job.`,
          errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
        });
      }
      dto = {
        ...dto,
        status: BookingStatus.PENDING_COLLECTION,
        note: `Work is done. ₹${formatRupees(owed)} is still to be collected.`,
      };
      transition = { ...transition, to: BookingStatus.PENDING_COLLECTION };
    }

    const cashAmount = Number(booking.finalAdditionalAmount ?? 0);
    const isCashReceivedNow =
      dto.status === BookingStatus.COMPLETED &&
      booking.extraChargePaymentMethod === 'CASH' &&
      cashAmount > 0 &&
      !booking.payments.some(
        (payment) => payment.type === PaymentType.ADDITIONAL && payment.paidAt,
      );

    const updated = await this.bookingRepository.transaction(async (tx) => {
      const transitioned = await this.bookingRepository.updateLifecycleStatus(
        tx,
        bookingId,
        dto,
        actor.userId,
        actor.role,
      );

      if (isCashReceivedNow) {
        await this.bookingRepository.recordCashPayment(tx, bookingId, cashAmount);
      }

      await this.bookingRepository.createTimelineEntry(tx, {
        bookingId,
        status: dto.status,
        changedByUserId: actor.userId,
        note: dto.note ?? this.defaultTimelineNote(transition.from, transition.to),
        latitude: dto.latitude,
        longitude: dto.longitude,
      });

      await this.bookingRepository.createAuditLog(tx, {
        userId: actor.userId,
        entityId: bookingId,
        oldValue: this.toJson({
          status: transition.from,
          cancelledAt: booking.cancelledAt,
          completedAt: booking.completedAt,
          failedAt: booking.failedAt,
        }),
        newValue: this.toJson({
          status: transition.to,
          cancelReason: dto.cancelReason,
          failureReason: dto.failureReason,
          note: dto.note,
        }),
      });

      return transitioned;
    });

    await this.bookingQueryCacheService.invalidate();

    // Broadcast real-time status update over WebSocket (fire-and-forget)
    if (this.trackingGateway) {
      try {
        this.trackingGateway.broadcastStatusUpdate(bookingId, dto.status);
      } catch (err: any) {
        this.logger.warn(`WS broadcast failed for booking ${bookingId}: ${err.message}`);
      }
    }

    // Notify admin when a booking is cancelled
    if (dto.status === BookingStatus.CANCELLED && this.adminNotifService) {
      const bookingRef = updated.bookingNumber ?? bookingId;
      this.adminNotifService
        .createAndBroadcast(
          AdminNotifType.BOOKING_CANCELLED,
          '🚫 Booking Cancelled',
          `Booking #${bookingRef} has been cancelled.`,
          { bookingId, bookingNumber: updated.bookingNumber, cancelReason: dto.cancelReason },
        )
        .catch(() => {
          /* silent */
        });
    }

    if (
      transition.from === BookingStatus.PENDING_COLLECTION &&
      dto.status === BookingStatus.COMPLETED
    ) {
      this.adminNotifService
        ?.createAndBroadcast(
          AdminNotifType.PAYMENT_CAPTURED,
          '💰 Pending Payment Collected',
          `₹${formatRupees(cashAmount)} was collected for booking #${updated.bookingNumber ?? bookingId}. The job is closed.`,
          { bookingId, bookingNumber: updated.bookingNumber, amount: cashAmount },
        )
        .catch(() => {
          /* silent */
        });
    }

    // Fire notifications asynchronously — failures must never break the transition
    this.sendTransitionNotifications(
      updated,
      transition.to,
      isCashReceivedNow ? cashAmount : 0,
    ).catch((err) =>
      this.logger.error(
        `Notification dispatch failed for booking ${bookingId} → ${transition.to}: ${err.message}`,
      ),
    );

    return {
      booking: updated,
      transition: {
        from: transition.from,
        to: transition.to,
        allowedNextStatuses: this.stateMachine.getAllowedTransitions(dto.status),
      },
    };
  }

  getAllowedTransitions(status: BookingStatus) {
    return this.stateMachine.getAllowedTransitions(status);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Notification helpers
  // ─────────────────────────────────────────────────────────────────────────

  private async sendTransitionNotifications(
    booking: any,
    newStatus: BookingStatus,
    cashReceived: number,
  ): Promise<void> {
    const notifications = this.buildNotifications(booking, newStatus, cashReceived);
    await Promise.allSettled(
      notifications.map((n) =>
        this.notificationService.sendPushNotification({
          userId: n.recipientUserId,
          title: n.title,
          body: n.body,
          type: n.type,
          payload: n.payload,
        }),
      ),
    );
  }

  /** True when the technician sends the same correct code again for a step that is already done. */
  private isRepeatedOtpStep(
    booking: NonNullable<Awaited<ReturnType<BookingRepository['findByIdForLifecycle']>>>,
    actor: AuthenticatedUser,
    dto: UpdateBookingStatusDto,
  ) {
    if (
      dto.status !== booking.status ||
      actor.role !== Role.TECHNICIAN ||
      booking.technician?.userId !== actor.userId
    ) {
      return false;
    }
    return (
      (dto.status === BookingStatus.IN_PROGRESS && otpMatches(booking.startOtp, dto.otp)) ||
      (dto.status === BookingStatus.COMPLETED && otpMatches(booking.completionOtp, dto.otp))
    );
  }

  private buildNotifications(
    booking: any,
    status: BookingStatus,
    cashReceived = 0,
  ): TransitionNotification[] {
    const bookingRef = booking.bookingNumber ?? booking.id;
    const customerUserId: string | undefined = booking.customer?.userId;
    const technicianUserId: string | undefined = booking.technician?.userId;
    const payload = { bookingId: booking.id, status };
    const technicianName: string = booking.technician?.user?.name?.trim() || 'Your technician';
    const technicianPhone: string | undefined = booking.technician?.user?.phone;

    /** One notice for each person who can be reached. */
    const notices = (
      messages: Array<Omit<TransitionNotification, 'recipientUserId' | 'type'> & { to?: string }>,
    ): TransitionNotification[] =>
      messages.flatMap(({ to, ...message }) =>
        to
          ? [{ payload, ...message, recipientUserId: to, type: NotificationType.BOOKING_UPDATE }]
          : [],
      );

    switch (status) {
      case BookingStatus.ASSIGNED:
        if (!technicianUserId) return [];
        return [
          {
            recipientUserId: technicianUserId,
            title: 'New Job Assigned',
            body: `Booking ${bookingRef} has been assigned to you. Please accept or reject within 15 minutes.`,
            type: NotificationType.ASSIGNMENT,
            payload,
          },
        ];

      case BookingStatus.ACCEPTED:
        if (!customerUserId) return [];
        return [
          {
            recipientUserId: customerUserId,
            title: 'Technician Accepted',
            body: `${technicianName} has accepted booking ${bookingRef} and will arrive at the scheduled time.${technicianPhone ? ` Contact: ${technicianPhone}` : ''}`,
            type: NotificationType.BOOKING_UPDATE,
            payload,
          },
        ];

      case BookingStatus.EN_ROUTE:
        if (!customerUserId) return [];
        return [
          {
            recipientUserId: customerUserId,
            title: 'Technician On the Way',
            body: `Your technician is on the way for booking ${bookingRef}.`,
            type: NotificationType.BOOKING_UPDATE,
            payload,
          },
        ];

      case BookingStatus.ARRIVED:
        if (!customerUserId) return [];
        return [
          {
            recipientUserId: customerUserId,
            title: 'Technician Arrived',
            body: `Your technician has arrived for booking ${bookingRef}.`,
            type: NotificationType.BOOKING_UPDATE,
            payload,
          },
        ];

      case BookingStatus.IN_PROGRESS:
        return notices([
          {
            to: customerUserId,
            title: 'Service Started',
            body: `The service for booking ${bookingRef} has started.`,
          },
          {
            to: technicianUserId,
            title: 'Work Started',
            body: `The start code for booking ${bookingRef} is correct. You can begin the work.`,
          },
        ]);

      case BookingStatus.PENDING_COLLECTION:
        return notices([
          {
            to: customerUserId,
            title: 'Payment Pending',
            body: `₹${formatRupees(extraChargeOwed(booking))} is still to be paid for booking ${bookingRef}.`,
          },
          {
            to: technicianUserId,
            title: 'Payment Pending',
            body: `₹${formatRupees(extraChargeOwed(booking))} is still to be collected for booking ${bookingRef}.`,
          },
        ]);

      case BookingStatus.COMPLETED:
        return notices([
          ...(cashReceived > 0
            ? [
                {
                  to: customerUserId,
                  title: 'Cash Payment Received ✅',
                  body: `₹${formatRupees(cashReceived)} was received in cash for booking ${bookingRef}.`,
                },
              ]
            : []),
          {
            to: customerUserId,
            title: 'Service Completed ✅',
            body: `Booking ${bookingRef} is complete. How was the experience? Please leave a rating.`,
            payload: { ...payload, screen: 'rating' },
          },
          {
            to: technicianUserId,
            title: 'Job Completed ✅',
            body: `Booking ${bookingRef} is complete. Well done!`,
          },
        ]);

      case BookingStatus.CANCELLED: {
        const targets: TransitionNotification[] = [];
        if (customerUserId) {
          targets.push({
            recipientUserId: customerUserId,
            title: 'Booking Cancelled',
            body: `Booking ${bookingRef} has been cancelled.`,
            type: NotificationType.BOOKING_UPDATE,
            payload,
          });
        }
        if (technicianUserId) {
          targets.push({
            recipientUserId: technicianUserId,
            title: 'Job Cancelled',
            body: `Job ${bookingRef} has been cancelled.`,
            type: NotificationType.BOOKING_UPDATE,
            payload,
          });
        }
        return targets;
      }

      case BookingStatus.FAILED:
        if (!customerUserId) return [];
        return [
          {
            recipientUserId: customerUserId,
            title: 'Service Could Not Be Completed',
            body: `Unfortunately, booking ${bookingRef} could not be completed. Our team will reach out to you.`,
            type: NotificationType.BOOKING_UPDATE,
            payload,
          },
        ];

      default:
        return [];
    }
  }

  private defaultTimelineNote(from: BookingStatus, to: BookingStatus) {
    return `Booking status changed from ${from} to ${to}`;
  }

  private toJson(value: unknown) {
    return JSON.parse(JSON.stringify(value));
  }
}
