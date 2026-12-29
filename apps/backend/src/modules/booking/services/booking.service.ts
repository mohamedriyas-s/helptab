import { ErrorCodes } from '@fixhub/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { BookingStatus, NotificationType, PaymentStatus, Role } from '@prisma/client';

import { PrismaService } from '../../../common/database/prisma.service';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { AuthenticatedUser } from '../../../common/interfaces/auth.interface';
import { StorageService } from '../../../common/storage/storage.service';
import { generateOtp } from '../../../common/utils/helpers.util';
import {
  AdminNotificationService,
  AdminNotifType,
} from '../../admin/services/admin-notification.service';
import { NotificationService } from '../../notification/services/notification.service';
import { TrackingGateway } from '../../tracking/tracking.gateway';
import {
  AvailableSlotsQueryDto,
  BookingSummaryDto,
  CheckTechniciansQueryDto,
  ConfirmBookingDto,
  CreateBookingDto,
  CreateBookingMediaDto,
  CreateReviewDto,
  FinalizeAmountDto,
  ProposeAdditionalChargeDto,
  ProposeRevisionDto,
  UpdateIssueDto,
} from '../dto';
import { BookingRepository } from '../repositories/booking.repository';
import { MAX_OTP_RESENDS } from '../utils/booking-otp.util';
import {
  extraChargeOwed,
  formatRupees,
  slotsOverlap,
  TECHNICIAN_BUSY_STATUSES,
} from '../utils/booking-rules.util';
import { lockScheduleDay } from '../utils/schedule-lock.util';
import { BookingLockService } from './booking-lock.service';
import { BookingQueryCacheService } from './booking-query-cache.service';

const DRAFT_TTL_SECONDS = 10 * 60;

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly bookingLockService: BookingLockService,
    private readonly storageService: StorageService,
    private readonly bookingQueryCacheService: BookingQueryCacheService,
    private readonly prisma: PrismaService,
    @Optional() private readonly adminNotifService?: AdminNotificationService,
    @Optional() private readonly notificationService?: NotificationService,
    @Optional() private readonly trackingGateway?: TrackingGateway,
  ) {}

  async listByUser(userId: string, role: string, pagination: PaginationDto) {
    return this.bookingRepository.findByUser(userId, role, pagination);
  }

  async findById(id: string, _user: AuthenticatedUser) {
    const booking = await this.bookingRepository.findById(id);
    if (!booking) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }
    return booking;
  }

  async getSummary(user: AuthenticatedUser, dto: BookingSummaryDto) {
    const context = await this.validateCreationContext(user, dto);
    await this.ensureSlotAvailable(
      context.serviceArea.id,
      context.service.id,
      context.address.id,
      context.scheduledDate,
      dto.scheduledSlot,
    );

    return this.buildSummary(dto, context);
  }

  async createDraft(user: AuthenticatedUser, dto: CreateBookingDto) {
    const context = await this.validateCreationContext(user, dto);
    const lockKey = `slot:${context.serviceArea.id}:${context.service.id}:${context.scheduledDate.toISOString().split('T')[0]}:${dto.scheduledSlot}`;
    const token = await this.bookingLockService.acquire(lockKey);

    if (!token) {
      throw new ConflictException({
        message: 'Selected slot is being reserved. Please try again.',
        errorCode: ErrorCodes.BOOKING_SLOT_UNAVAILABLE,
      });
    }

    try {
      await this.ensureSlotAvailable(
        context.serviceArea.id,
        context.service.id,
        context.address.id,
        context.scheduledDate,
        dto.scheduledSlot,
      );
      const bookingNumber = await this.bookingLockService.nextBookingNumber(new Date());

      const platformFee = 49;
      const booking = await this.bookingRepository.transaction((tx) =>
        this.bookingRepository.createBooking(tx, {
          bookingNumber,
          customerId: context.customer.id,
          subServiceId: context.service.id,
          addressId: context.address.id,
          scheduledDate: context.scheduledDate,
          scheduledSlot: dto.scheduledSlot,
          description: dto.description,
          issueTags: dto.issueTags ?? [],
          contactNumber: dto.contactNumber,
          platformFee,
          totalAmount: Number(context.service.basePrice) + platformFee,
          status: BookingStatus.DRAFT,
          userId: user.userId,
        }),
      );

      await this.bookingLockService.setDraftExpiry(booking.id, DRAFT_TTL_SECONDS);
      await this.bookingQueryCacheService.invalidate();

      return {
        booking,
        summary: this.buildSummary(dto, context),
        draftExpiresInSeconds: DRAFT_TTL_SECONDS,
      };
    } finally {
      await this.bookingLockService.release(lockKey, token);
    }
  }

  async confirmBooking(user: AuthenticatedUser, bookingId: string, dto: ConfirmBookingDto) {
    const customer = await this.validateCustomer(user);
    const draft = await this.bookingRepository.findDraftForCustomer(bookingId, customer.id);

    if (!draft) {
      throw new NotFoundException({
        message: 'Draft booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    const isDraftActive = await this.bookingLockService.isDraftActive(bookingId);

    if (!isDraftActive) {
      throw new BadRequestException({
        message: 'Draft booking has expired. Please create a new draft.',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const context = dto.booking
      ? await this.validateCreationContext(user, dto.booking)
      : {
          customer,
          address: draft.address,
          service: draft.subService,
          serviceArea: await this.requireServiceArea(draft.address.pincode),
          scheduledDate: draft.scheduledDate,
        };
    const scheduledSlot = dto.booking?.scheduledSlot ?? draft.scheduledSlot;
    const lockKey = `slot:${context.serviceArea.id}:${context.service.id}:${context.scheduledDate.toISOString().split('T')[0]}:${scheduledSlot}`;
    const token = await this.bookingLockService.acquire(lockKey);

    if (!token) {
      throw new ConflictException({
        message: 'Selected slot is being reserved. Please try again.',
        errorCode: ErrorCodes.BOOKING_SLOT_UNAVAILABLE,
      });
    }

    try {
      await this.ensureSlotAvailable(
        context.serviceArea.id,
        context.service.id,
        context.address.id,
        context.scheduledDate,
        scheduledSlot,
        draft.id,
      );

      const startOtp = generateOtp(4);
      const confirmed = await this.bookingRepository.transaction((tx) =>
        dto.booking
          ? this.bookingRepository.updateDraftAndConfirm(tx, draft.id, {
              subServiceId: context.service.id,
              addressId: context.address.id,
              scheduledDate: context.scheduledDate,
              scheduledSlot,
              description: dto.booking.description,
              totalAmount: Number(context.service.basePrice),
              userId: user.userId,
              startOtp,
            })
          : this.bookingRepository.updateBookingStatus(
              tx,
              draft.id,
              BookingStatus.CONFIRMED,
              user.userId,
              startOtp,
            ),
      );

      await this.bookingLockService.clearDraftExpiry(bookingId);
      await this.bookingQueryCacheService.invalidate();

      // Notify admin of new confirmed booking (fire-and-forget)
      this.adminNotifService
        ?.createAndBroadcast(
          AdminNotifType.NEW_BOOKING,
          '📋 New Booking Confirmed',
          `Booking #${confirmed.bookingNumber} has been confirmed by a customer.`,
          { bookingId: confirmed.id, bookingNumber: confirmed.bookingNumber },
        )
        .catch((err) => {
          this.logger.warn(
            `Failed to broadcast booking confirmation to admin: ${err?.message ?? err}`,
          );
        });

      return {
        booking: confirmed,
        confirmation: {
          bookingId: confirmed.id,
          bookingNumber: confirmed.bookingNumber,
          status: confirmed.status,
          scheduledDate: confirmed.scheduledDate,
          scheduledSlot: confirmed.scheduledSlot,
        },
      };
    } finally {
      await this.bookingLockService.release(lockKey, token);
    }
  }

  async prepareMediaUpload(user: AuthenticatedUser, bookingId: string, dto: CreateBookingMediaDto) {
    const customer = await this.validateCustomer(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking || booking.customerId !== customer.id) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    const mediaAllowedStatuses: BookingStatus[] = [BookingStatus.DRAFT, BookingStatus.CONFIRMED];

    if (!mediaAllowedStatuses.includes(booking.status)) {
      throw new BadRequestException({
        message: 'Media can be attached only during booking creation',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const key = this.storageService.generateKey(`bookings/${bookingId}`, dto.fileName);
    const uploadUrl = await this.storageService.getUploadUrl({
      key,
      contentType: dto.contentType,
    });
    const media = dto.url
      ? await this.bookingRepository.transaction((tx) =>
          this.bookingRepository.createMedia(tx, bookingId, user.userId, key, dto),
        )
      : null;

    if (media) {
      await this.bookingQueryCacheService.invalidate();
    }

    return {
      key,
      uploadUrl,
      media,
      message: dto.url
        ? 'Booking media attached successfully'
        : 'Upload URL generated successfully',
    };
  }

  async assignTechnician(
    bookingId: string,
    technicianId: string,
    actor: AuthenticatedUser,
    reason?: string,
  ) {
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    const reassignableStatuses: BookingStatus[] = [
      BookingStatus.CONFIRMED,
      BookingStatus.ASSIGNED,
      BookingStatus.ACCEPTED,
      BookingStatus.EN_ROUTE,
      BookingStatus.ARRIVED,
      BookingStatus.IN_PROGRESS,
    ];

    // Bookings made by an admin are not paid online, so they have no payment to check
    const isUnpaid =
      booking.status === BookingStatus.PENDING_PAYMENT ||
      (!booking.technicianId &&
        booking.createdBy === booking.customer?.userId &&
        booking.payment?.status !== PaymentStatus.CAPTURED);

    if (isUnpaid) {
      throw new BadRequestException({
        message: 'This booking is not paid yet. A technician can be assigned after the payment.',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    if (!reassignableStatuses.includes(booking.status)) {
      throw new BadRequestException({
        message: 'Cannot assign or reassign technician in the current booking status',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    if (booking.technicianId === technicianId) {
      throw new ConflictException({
        message: 'Technician is already assigned to this booking',
        errorCode: ErrorCodes.BOOKING_ALREADY_ASSIGNED,
      });
    }

    const tech = await this.prisma.technician.findUnique({
      where: { id: technicianId, deletedAt: null },
      include: { user: true },
    });

    if (!tech || !tech.user?.isActive) {
      throw new NotFoundException({
        message: 'Technician not found or inactive',
        errorCode: ErrorCodes.TECHNICIAN_NOT_FOUND,
      });
    }

    if (tech.verificationStatus !== 'VERIFIED') {
      throw new BadRequestException({
        message: 'This technician is not approved yet and cannot be given jobs',
        errorCode: ErrorCodes.VALIDATION_ERROR,
      });
    }

    const previousTechnicianId = booking.technicianId;
    const isReassignment = Boolean(previousTechnicianId);
    const trimmedReason = reason?.trim();

    const updated = await this.bookingRepository.transaction(async (tx) => {
      await lockScheduleDay(tx, booking.scheduledDate);
      const sameDayJobs = await tx.booking.findMany({
        where: {
          technicianId,
          scheduledDate: booking.scheduledDate,
          status: { in: TECHNICIAN_BUSY_STATUSES },
        },
        select: { bookingNumber: true, scheduledSlot: true },
      });
      const clash = sameDayJobs.find((job) =>
        slotsOverlap(job.scheduledSlot, booking.scheduledSlot),
      );
      if (clash) {
        throw new ConflictException({
          message: `This technician already has booking ${clash.bookingNumber} at this time`,
          errorCode: ErrorCodes.BOOKING_SLOT_UNAVAILABLE,
        });
      }

      const assigned = await this.bookingRepository.assignTechnician(
        tx,
        bookingId,
        technicianId,
        actor.userId,
        isReassignment,
      );

      await this.bookingRepository.createTimelineEntry(tx, {
        bookingId,
        status: BookingStatus.ASSIGNED,
        changedByUserId: actor.userId,
        note: isReassignment
          ? `Admin reassigned technician${trimmedReason ? `: ${trimmedReason}` : ''}`
          : 'Admin assigned technician to booking',
      });

      if (isReassignment) {
        await this.bookingRepository.createAuditLog(tx, {
          userId: actor.userId,
          entityId: bookingId,
          oldValue: { status: booking.status, technicianId: previousTechnicianId },
          newValue: {
            status: BookingStatus.ASSIGNED,
            technicianId,
            ...(trimmedReason ? { reason: trimmedReason } : {}),
          },
        });
      }

      return assigned;
    });

    await this.bookingQueryCacheService.invalidate();

    // Broadcast real-time status update over WebSocket for foreground apps
    try {
      this.trackingGateway?.broadcastStatusUpdate(bookingId, BookingStatus.ASSIGNED);
    } catch (err: unknown) {
      this.logger.warn(
        `Failed to broadcast technician assignment via WebSocket: ${(err as Error)?.message ?? String(err)}`,
      );
    }

    // Notify admin of technician assignment (fire-and-forget)
    this.adminNotifService
      ?.createAndBroadcast(
        AdminNotifType.TECHNICIAN_ASSIGNED,
        isReassignment ? '🔄 Technician Reassigned' : '🔧 Technician Assigned',
        isReassignment
          ? `Booking #${updated.bookingNumber} was reassigned to another technician.`
          : `A technician has been assigned to booking #${updated.bookingNumber}.`,
        { bookingId: updated.id, bookingNumber: updated.bookingNumber, technicianId },
      )
      .catch((err) => {
        this.logger.warn(
          `Failed to broadcast technician assignment to admin: ${err?.message ?? err}`,
        );
      });

    // Notify previous technician when reassigned
    if (previousTechnicianId && this.notificationService) {
      try {
        const prevTech = await this.prisma.technician.findUnique({
          where: { id: previousTechnicianId },
          include: { user: true },
        });
        if (prevTech?.user?.id) {
          await this.notificationService.sendPushNotification({
            userId: prevTech.user.id,
            title: 'Job Reassigned',
            body: `Booking #${updated.bookingNumber} has been reassigned to another technician.`,
            type: 'BOOKING_UPDATE',
            payload: { bookingId: updated.id, screen: 'my_jobs' },
          });
        }
      } catch (err: unknown) {
        this.logger.error(
          `Failed to notify previous technician (${previousTechnicianId}): ${(err as Error)?.message ?? String(err)}`,
        );
      }
    }

    // Notify assigned technician via in-app notification & high-priority push
    if (tech.user?.id && this.notificationService) {
      try {
        await this.notificationService.sendPushNotification({
          userId: tech.user.id,
          title: '🔧 New Job Assigned',
          body: `You have been assigned to booking #${updated.bookingNumber}. Tap to view details and accept.`,
          type: 'ASSIGNMENT',
          payload: { bookingId: updated.id, screen: 'job_details' },
        });
      } catch (err: unknown) {
        this.logger.error(
          `Failed to send notification to technician (${tech.user.id}): ${(err as Error)?.message ?? String(err)}`,
        );
      }
    } else if (!tech.user?.id) {
      this.logger.warn(
        `Technician ${technicianId} has no linked user account for push notifications`,
      );
    }

    // Notify customer that a technician has been assigned/updated
    if (updated.customerId && this.notificationService) {
      try {
        const cust = await this.prisma.customer.findUnique({
          where: { id: updated.customerId },
          include: { user: true },
        });
        if (cust?.user?.id) {
          await this.notificationService.sendPushNotification({
            userId: cust.user.id,
            title: isReassignment ? 'Technician Updated ✅' : 'Technician Assigned ✅',
            body: isReassignment
              ? `A new technician has been assigned to your booking #${updated.bookingNumber}.`
              : `A technician has been assigned to your booking #${updated.bookingNumber}.`,
            type: 'BOOKING_UPDATE',
            payload: { bookingId: updated.id, screen: 'booking_detail' },
          });
        }
      } catch (err: unknown) {
        this.logger.error(
          `Failed to send notification to customer: ${(err as Error)?.message ?? String(err)}`,
        );
      }
    }

    return updated;
  }

  async updateNotes(bookingId: string, notes: string | undefined, actorUserId: string) {
    const booking = await this.bookingRepository.findById(bookingId);
    if (!booking) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    const updated = await this.bookingRepository.updateNotes(bookingId, notes, actorUserId);

    await this.bookingQueryCacheService.invalidate();
    return updated;
  }

  async updateIssueDetails(user: AuthenticatedUser, bookingId: string, dto: UpdateIssueDto) {
    const customer = await this.validateCustomer(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking || booking.customerId !== customer.id) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    if (
      booking.status === BookingStatus.COMPLETED ||
      booking.status === BookingStatus.CANCELLED ||
      booking.status === BookingStatus.FAILED
    ) {
      throw new BadRequestException({
        message: 'Cannot update issue details after booking is closed',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const updated = await this.bookingRepository.updateIssueDetails(
      bookingId,
      dto.description,
      user.userId,
    );

    await this.bookingQueryCacheService.invalidate();
    return updated;
  }

  async submitReview(user: AuthenticatedUser, bookingId: string, dto: CreateReviewDto) {
    const customer = await this.validateCustomer(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking || booking.customerId !== customer.id) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    if (
      booking.status !== BookingStatus.COMPLETED &&
      booking.status !== BookingStatus.PENDING_COLLECTION
    ) {
      throw new BadRequestException({
        message: 'Reviews can only be submitted after the service is done',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    if (booking.review) {
      throw new ConflictException({ message: 'This booking has already been reviewed' });
    }

    if (!booking.technicianId) {
      throw new BadRequestException({ message: 'No technician assigned to this booking' });
    }

    const review = await this.bookingRepository.createReview(
      bookingId,
      customer.id,
      booking.technicianId,
      dto.rating,
      dto.comment,
    );

    await this.bookingQueryCacheService.invalidate();

    const techUserId = booking.technician?.userId;
    if (techUserId && this.notificationService) {
      try {
        const commentPreview = dto.comment?.trim() ? ` "${dto.comment.trim()}"` : '';
        await this.notificationService.sendPushNotification({
          userId: techUserId,
          title: `New ${dto.rating}★ Rating Received`,
          body: `A customer rated you ${dto.rating}/5 for booking #${booking.bookingNumber}.${commentPreview}`,
          type: NotificationType.BOOKING_UPDATE,
          payload: { bookingId: booking.id, screen: 'reviews', rating: String(dto.rating) },
        });
      } catch (err: unknown) {
        this.logger.warn(
          `Failed to notify technician ${techUserId} of new review: ${(err as Error)?.message ?? String(err)}`,
        );
      }
    }

    return review;
  }

  async proposeRevision(user: AuthenticatedUser, bookingId: string, dto: ProposeRevisionDto) {
    const technicianId = await this.resolveLinkedTechnicianId(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking || booking.technicianId !== technicianId) {
      throw new NotFoundException({
        message: 'Job not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    if (booking.status !== BookingStatus.IN_PROGRESS) {
      throw new BadRequestException({
        message: 'Price revision can only be proposed when job is IN_PROGRESS',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const hasPriorRevisionInTimeline =
      Array.isArray((booking as any).timeline) &&
      (booking as any).timeline.some(
        (entry: any) => entry.status === BookingStatus.PRICE_REVISION_PENDING,
      );
    const priorRevisionDb =
      !hasPriorRevisionInTimeline && (this.prisma as any).bookingTimeline?.findFirst
        ? await this.prisma.bookingTimeline.findFirst({
            where: { bookingId, status: BookingStatus.PRICE_REVISION_PENDING },
            select: { id: true },
          })
        : null;

    if (
      booking.customerConsentAt != null ||
      booking.revisedAmount != null ||
      booking.additionalAmount != null ||
      hasPriorRevisionInTimeline ||
      priorRevisionDb != null
    ) {
      throw new BadRequestException({
        message: 'An additional charge has already been requested for this booking',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    // Determine additionalAmount and revisedAmount
    let additionalAmount: number;
    let revisedAmount: number;
    const currentTotal = Number(booking.totalAmount);

    if (dto.amount !== undefined && dto.amount !== null) {
      additionalAmount = Number(dto.amount);
      revisedAmount =
        dto.revisedAmount !== undefined && dto.revisedAmount !== null
          ? Number(dto.revisedAmount)
          : currentTotal + additionalAmount;
    } else if (dto.revisedAmount !== undefined && dto.revisedAmount !== null) {
      revisedAmount = Number(dto.revisedAmount);
      additionalAmount = Math.max(0, revisedAmount - currentTotal);
    } else {
      throw new BadRequestException({
        message: 'Either amount or revisedAmount must be provided',
        errorCode: ErrorCodes.VALIDATION_ERROR,
      });
    }

    const trimmedDesc = dto.description?.trim();
    const trimmedReason = dto.reason?.trim() || dto.note?.trim();

    const description = trimmedDesc || undefined;
    const reason = trimmedReason || undefined;

    const fmtAmt = (n: number) => (Number.isInteger(n) ? n.toFixed(0) : n.toFixed(2));
    const timelineNote = trimmedDesc
      ? `Additional charge of ₹${fmtAmt(additionalAmount)} proposed (${trimmedDesc})${trimmedReason ? `: ${trimmedReason}` : ''}`
      : `Additional charge of ₹${fmtAmt(additionalAmount)} proposed${trimmedReason ? `: ${trimmedReason}` : ''}`;

    const updated = await this.bookingRepository.transaction(async (tx) => {
      const b = await this.bookingRepository.setPriceRevision(
        tx,
        bookingId,
        {
          revisedAmount,
          additionalAmount,
          description,
          note: reason,
        },
        user.userId,
      );

      await this.bookingRepository.createTimelineEntry(tx, {
        bookingId,
        status: BookingStatus.PRICE_REVISION_PENDING,
        changedByUserId: user.userId,
        note: timelineNote,
      });

      return b;
    });

    // Notify customer about additional charge request
    if (booking.customerId && this.notificationService) {
      try {
        const cust = await this.prisma.customer.findUnique({
          where: { id: booking.customerId },
          include: { user: true },
        });
        if (cust?.user?.id) {
          const pushBody = trimmedDesc
            ? `Technician requested ₹${fmtAmt(additionalAmount)} extra for "${trimmedDesc}" on booking #${booking.bookingNumber}. Please review and approve.`
            : `Technician requested ₹${fmtAmt(additionalAmount)} additional charge for booking #${booking.bookingNumber}. Please review and approve.`;

          await this.notificationService.sendPushNotification({
            userId: cust.user.id,
            title: 'Additional Charge Requested 💰',
            body: pushBody,
            type: NotificationType.BOOKING_UPDATE,
            payload: { bookingId: booking.id, screen: 'booking_detail', subType: 'PRICE_REVISION' },
          });
        }
      } catch (err: unknown) {
        this.logger.error(
          `Failed to send additional charge notification to customer: ${(err as Error)?.message ?? String(err)}`,
        );
      }
    }

    if (this.trackingGateway) {
      try {
        this.trackingGateway.broadcastStatusUpdate(bookingId, BookingStatus.PRICE_REVISION_PENDING);
      } catch (err) {
        this.logger.warn(`Failed to broadcast status update for booking ${bookingId}: ${err}`);
      }
    }

    await this.bookingQueryCacheService.invalidate();
    return updated;
  }

  async proposeAdditionalCharge(
    user: AuthenticatedUser,
    bookingId: string,
    dto: ProposeAdditionalChargeDto,
  ) {
    return this.proposeRevision(user, bookingId, {
      amount: dto.amount,
      description: dto.description,
      reason: dto.reason,
      note: dto.reason,
    });
  }

  async approveRevision(user: AuthenticatedUser, bookingId: string) {
    const customer = await this.validateCustomer(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking || booking.customerId !== customer.id) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    if (booking.status !== BookingStatus.PRICE_REVISION_PENDING) {
      throw new BadRequestException({
        message: 'No pending price revision for this booking',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const additionalAmount = Number(
      booking.additionalAmount ?? Number(booking.revisedAmount) - Number(booking.totalAmount),
    );

    const updated = await this.bookingRepository.transaction(async (tx) => {
      const b = await this.bookingRepository.approveRevision(tx, bookingId, user.userId);
      const revisedTotal = Number(b.totalAmount) + Number(b.approvedAdditionalAmount ?? 0);
      const revisedTotalStr = Number.isInteger(revisedTotal)
        ? revisedTotal.toFixed(0)
        : revisedTotal.toFixed(2);
      await this.bookingRepository.createTimelineEntry(tx, {
        bookingId,
        status: BookingStatus.IN_PROGRESS,
        changedByUserId: user.userId,
        note: `Additional charge of ₹${Number.isInteger(additionalAmount) ? additionalAmount.toFixed(0) : additionalAmount.toFixed(2)} approved by customer. Revised total: ₹${revisedTotalStr}.`,
      });
      return b;
    });

    // Notify technician about approval
    const techUserId = booking.technician?.userId;
    if (techUserId && this.notificationService) {
      try {
        await this.notificationService.sendPushNotification({
          userId: techUserId,
          title: 'Additional Charge Approved ✅',
          body: `Customer approved the additional charge of ₹${Number.isInteger(additionalAmount) ? additionalAmount.toFixed(0) : additionalAmount.toFixed(2)} for booking #${booking.bookingNumber}. You can proceed with the work.`,
          type: NotificationType.BOOKING_UPDATE,
          payload: {
            bookingId: booking.id,
            screen: 'job_detail',
            subType: 'PRICE_REVISION_APPROVED',
          },
        });
      } catch (err: unknown) {
        this.logger.error(
          `Failed to send additional charge approval notification to technician: ${(err as Error)?.message ?? String(err)}`,
        );
      }
    }

    if (this.trackingGateway) {
      try {
        this.trackingGateway.broadcastStatusUpdate(bookingId, BookingStatus.IN_PROGRESS);
      } catch (err) {
        this.logger.warn(`Failed to broadcast status update for booking ${bookingId}: ${err}`);
      }
    }

    await this.bookingQueryCacheService.invalidate();
    return updated;
  }

  async rejectRevision(user: AuthenticatedUser, bookingId: string) {
    const customer = await this.validateCustomer(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking || booking.customerId !== customer.id) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    if (booking.status !== BookingStatus.PRICE_REVISION_PENDING) {
      throw new BadRequestException({
        message: 'No pending price revision for this booking',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const additionalAmount = Number(
      booking.additionalAmount ?? Number(booking.revisedAmount) - Number(booking.totalAmount),
    );

    const updated = await this.bookingRepository.transaction(async (tx) => {
      const b = await this.bookingRepository.rejectRevision(tx, bookingId, user.userId);
      await this.bookingRepository.createTimelineEntry(tx, {
        bookingId,
        status: BookingStatus.IN_PROGRESS,
        changedByUserId: user.userId,
        note: `Additional charge of ₹${Number.isInteger(additionalAmount) ? additionalAmount.toFixed(0) : additionalAmount.toFixed(2)} declined by customer. Technician to proceed with original service scope at ₹${Number.isInteger(Number(booking.totalAmount)) ? Number(booking.totalAmount).toFixed(0) : Number(booking.totalAmount).toFixed(2)}.`,
      });
      return b;
    });

    // Notify technician about rejection
    const techUserId = booking.technician?.userId;
    if (techUserId && this.notificationService) {
      try {
        await this.notificationService.sendPushNotification({
          userId: techUserId,
          title: 'Additional Charge Declined ⚠️',
          body: `Customer declined the additional charge of ₹${Number.isInteger(additionalAmount) ? additionalAmount.toFixed(0) : additionalAmount.toFixed(2)} for booking #${booking.bookingNumber}. Please proceed with the original service scope.`,
          type: NotificationType.BOOKING_UPDATE,
          payload: {
            bookingId: booking.id,
            screen: 'job_detail',
            subType: 'PRICE_REVISION_REJECTED',
          },
        });
      } catch (err: unknown) {
        this.logger.error(
          `Failed to send additional charge rejection notification to technician: ${(err as Error)?.message ?? String(err)}`,
        );
      }
    }

    if (this.trackingGateway) {
      try {
        this.trackingGateway.broadcastStatusUpdate(bookingId, BookingStatus.IN_PROGRESS);
      } catch (err) {
        this.logger.warn(`Failed to broadcast status update for booking ${bookingId}: ${err}`);
      }
    }

    await this.bookingQueryCacheService.invalidate();
    return updated;
  }

  async finalizeAmount(user: AuthenticatedUser, bookingId: string, dto: FinalizeAmountDto) {
    const technicianId = await this.resolveLinkedTechnicianId(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    if (booking.technicianId !== technicianId) {
      throw new ForbiddenException({
        message: 'Only the assigned technician can finalize the bill',
        errorCode: ErrorCodes.AUTH_FORBIDDEN,
      });
    }

    if (booking.status !== BookingStatus.IN_PROGRESS) {
      throw new BadRequestException({
        message:
          booking.status === BookingStatus.PRICE_REVISION_PENDING
            ? 'The customer has not answered the additional charge request yet'
            : 'Job must be in progress to finalize amount',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const completionOtp = generateOtp(4);
    const paymentMethod = dto.paymentMethod ?? 'ONLINE';

    const updated = await this.bookingRepository.transaction(async (tx) => {
      const b = await this.bookingRepository.finalizeAmount(tx, bookingId, {
        finalAdditionalAmount: dto.finalAdditionalAmount,
        paymentMethod,
        completionOtp,
        actorUserId: user.userId,
      });

      const finalExtraAmt = Number(dto.finalAdditionalAmount);
      const finalExtraStr = Number.isInteger(finalExtraAmt)
        ? finalExtraAmt.toFixed(0)
        : finalExtraAmt.toFixed(2);
      const note =
        dto.finalAdditionalAmount > 0
          ? `Technician finalized bill: ₹${finalExtraStr} extra charge. Payment mode: ${paymentMethod}.`
          : `Technician finalized bill with zero additional charge. Ready for completion verification.`;

      await this.bookingRepository.createTimelineEntry(tx, {
        bookingId,
        status: BookingStatus.AWAITING_COMPLETION_VERIFICATION,
        changedByUserId: user.userId,
        note,
      });

      return b;
    });

    await this.bookingQueryCacheService.invalidate();

    if (this.trackingGateway) {
      try {
        this.trackingGateway.broadcastStatusUpdate(
          bookingId,
          BookingStatus.AWAITING_COMPLETION_VERIFICATION,
        );
      } catch (err: any) {
        this.logger.warn(`WS broadcast failed for booking ${bookingId}: ${err?.message}`);
      }
    }

    const customerUserId = booking.customer?.userId;
    if (customerUserId && this.notificationService) {
      try {
        const isCashOrZero = paymentMethod === 'CASH' || dto.finalAdditionalAmount === 0;
        await this.notificationService.sendPushNotification({
          userId: customerUserId,
          title: isCashOrZero ? 'Job Finished - Verification Ready' : 'Final Bill Ready 💳',
          body: isCashOrZero
            ? `Technician has finished the service for booking #${booking.bookingNumber}. Your completion OTP is ready. Share it once you are satisfied.`
            : `Technician has finalized the bill for booking #${booking.bookingNumber} (Extra: ₹${Number.isInteger(Number(dto.finalAdditionalAmount)) ? Number(dto.finalAdditionalAmount).toFixed(0) : Number(dto.finalAdditionalAmount).toFixed(2)}). Pay to receive your completion OTP.`,
          type: NotificationType.BOOKING_UPDATE,
          payload: {
            bookingId: booking.id,
            screen: 'booking_detail',
            subType: 'AWAITING_COMPLETION_VERIFICATION',
          },
        });
      } catch (err: unknown) {
        this.logger.error(
          `Failed to notify customer for bill finalization: ${(err as Error)?.message ?? String(err)}`,
        );
      }
    }

    return updated;
  }

  /** The technician received the unpaid extra charge in cash. */
  async collectCash(user: AuthenticatedUser, bookingId: string) {
    const { booking, owed } = await this.requireJobWithUnpaidCharge(user, bookingId);

    const updated = await this.bookingRepository.transaction(async (tx) => {
      const paid = await this.bookingRepository.collectExtraChargeCash(tx, bookingId, {
        amount: owed,
        completionOtp: generateOtp(4),
        scheduledDate: booking.scheduledDate,
        actorUserId: user.userId,
      });

      if (!paid) {
        throw new ConflictException({
          message: 'The customer has already paid the additional charge',
          errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
        });
      }

      await this.bookingRepository.createTimelineEntry(tx, {
        bookingId,
        status: booking.status,
        changedByUserId: user.userId,
        note: `Additional charge of ₹${formatRupees(owed)} received in cash by technician.`,
      });

      return paid;
    });

    await this.publishStatus(bookingId, booking.status);
    await this.notify(booking.customer?.userId, {
      title: 'Cash Payment Received ✅',
      body: `Your technician received ₹${formatRupees(owed)} in cash for booking #${booking.bookingNumber}. Share your completion OTP to close the job.`,
      payload: { bookingId, screen: 'booking_detail', subType: 'EXTRA_CHARGE_PAID' },
    });

    return updated;
  }

  /** Reminds the customer to pay the extra charge online. */
  async requestExtraPayment(user: AuthenticatedUser, bookingId: string) {
    const { booking, owed } = await this.requireJobWithUnpaidCharge(user, bookingId);
    const reason = booking.priceRevisionNote || booking.priceRevisionDescription;

    await this.notify(booking.customer?.userId, {
      title: 'Payment Requested 💳',
      body: `Please pay ₹${formatRupees(owed)} for booking #${booking.bookingNumber}${reason ? ` (${reason})` : ''}. Open the booking to pay online.`,
      payload: { bookingId, screen: 'booking_detail', subType: 'EXTRA_CHARGE_REQUESTED' },
    });

    return { message: 'Payment request sent to the customer', amount: owed };
  }

  /** The customer asks for a new start or completion code; the old one stops working. */
  async renewOtp(user: AuthenticatedUser, bookingId: string) {
    const customer = await this.validateCustomer(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking || booking.customerId !== customer.id) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    const startStatuses: BookingStatus[] = [
      BookingStatus.CONFIRMED,
      BookingStatus.ASSIGNED,
      BookingStatus.ACCEPTED,
      BookingStatus.EN_ROUTE,
      BookingStatus.ARRIVED,
    ];
    const completionStatuses: BookingStatus[] = [
      BookingStatus.AWAITING_COMPLETION_VERIFICATION,
      BookingStatus.PENDING_COLLECTION,
    ];
    const isStart = startStatuses.includes(booking.status);

    if (!isStart && !completionStatuses.includes(booking.status)) {
      throw new BadRequestException({
        message: 'This booking does not need a code now',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    if (!isStart && extraChargeOwed(booking) > 0) {
      throw new BadRequestException({
        message: 'Please pay the additional charge first',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const resends = isStart ? booking.startOtpResendCount : booking.completionOtpResendCount;
    if (resends >= MAX_OTP_RESENDS) {
      throw new ForbiddenException({
        message: 'You have asked for too many new codes. Please contact support.',
        errorCode: ErrorCodes.BOOKING_OTP_MAX_ATTEMPTS,
      });
    }

    const updated = await this.bookingRepository.renewOtp(
      bookingId,
      isStart ? 'start' : 'completion',
      generateOtp(4),
      booking.scheduledDate,
    );
    await this.bookingQueryCacheService.invalidate();
    return updated;
  }

  async departNextSlot(user: AuthenticatedUser, bookingId: string) {
    const technicianId = await this.resolveLinkedTechnicianId(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking) {
      throw new NotFoundException({
        message: 'Booking not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    if (booking.technicianId !== technicianId) {
      throw new ForbiddenException({
        message: 'Only the assigned technician can update departure',
        errorCode: ErrorCodes.AUTH_FORBIDDEN,
      });
    }

    if (booking.status !== BookingStatus.AWAITING_COMPLETION_VERIFICATION) {
      throw new BadRequestException({
        message: 'Can only mark departure while awaiting completion verification',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const owed = extraChargeOwed(booking);
    if (owed === 0) {
      throw new BadRequestException({
        message: 'Nothing is left to pay. Please enter the completion OTP to close the job.',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    const updated = await this.bookingRepository.transaction(async (tx) => {
      const b = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: BookingStatus.PENDING_COLLECTION,
          slotDepartureAt: new Date(),
          isPendingDelay: true,
          updatedBy: user.userId,
        },
      });

      await this.bookingRepository.createTimelineEntry(tx, {
        bookingId,
        status: BookingStatus.PENDING_COLLECTION,
        changedByUserId: user.userId,
        note: `Technician departed for next slot. Job status set to Pending Collection.`,
      });

      return b;
    });

    await this.publishStatus(bookingId, BookingStatus.PENDING_COLLECTION);
    await this.notify(booking.customer?.userId, {
      title: 'Payment Pending',
      body: `₹${formatRupees(owed)} is still to be paid for booking #${booking.bookingNumber}. Pay in the app to get your completion OTP.`,
      payload: { bookingId, screen: 'booking_detail', subType: 'PENDING_COLLECTION' },
    });
    await this.notify(booking.technician?.userId, {
      title: 'Payment Pending',
      body: `₹${formatRupees(owed)} is still to be collected for booking #${booking.bookingNumber}. The job stays open until it is paid.`,
      payload: { bookingId, screen: 'job_detail', subType: 'PENDING_COLLECTION' },
    });

    return updated;
  }

  private async requireJobWithUnpaidCharge(user: AuthenticatedUser, bookingId: string) {
    const technicianId = await this.resolveLinkedTechnicianId(user);
    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking || booking.technicianId !== technicianId) {
      throw new NotFoundException({
        message: 'Job not found',
        errorCode: ErrorCodes.BOOKING_NOT_FOUND,
      });
    }

    const owed = extraChargeOwed(booking);
    if (
      owed === 0 ||
      (booking.status !== BookingStatus.AWAITING_COMPLETION_VERIFICATION &&
        booking.status !== BookingStatus.PENDING_COLLECTION)
    ) {
      throw new BadRequestException({
        message: 'No additional charge is waiting to be paid for this job',
        errorCode: ErrorCodes.BOOKING_INVALID_STATUS,
      });
    }

    return { booking, owed };
  }

  private async publishStatus(bookingId: string, status: BookingStatus) {
    await this.bookingQueryCacheService.invalidate();
    try {
      this.trackingGateway?.broadcastStatusUpdate(bookingId, status);
    } catch (err: unknown) {
      this.logger.warn(
        `WS broadcast failed for booking ${bookingId}: ${(err as Error)?.message ?? String(err)}`,
      );
    }
  }

  /** Sends a booking notice. A failure is logged and never breaks the action itself. */
  private async notify(
    userId: string | undefined,
    message: { title: string; body: string; payload: Record<string, unknown> },
  ) {
    if (!userId) return;
    try {
      await this.notificationService?.sendPushNotification({
        userId,
        type: NotificationType.BOOKING_UPDATE,
        ...message,
      });
    } catch (err: unknown) {
      this.logger.error(
        `Failed to notify user ${userId}: ${(err as Error)?.message ?? String(err)}`,
      );
    }
  }

  /** Resolve the technician profile ID for a technician-role user. */
  private async resolveLinkedTechnicianId(user: AuthenticatedUser): Promise<string> {
    if (user.role !== Role.TECHNICIAN) {
      throw new ForbiddenException({
        message: 'Only technicians can perform this action',
        errorCode: ErrorCodes.AUTH_FORBIDDEN,
      });
    }
    const technician = await this.bookingRepository.findTechnicianProfileByUserId(user.userId);
    if (!technician) {
      throw new NotFoundException({
        message: 'Technician profile not found',
        errorCode: ErrorCodes.TECHNICIAN_NOT_FOUND,
      });
    }
    return technician.id;
  }

  private async validateCreationContext(user: AuthenticatedUser, dto: CreateBookingDto) {
    const customer = await this.validateCustomer(user);
    const address = await this.bookingRepository.findAddressForCustomer(customer.id, dto.addressId);

    if (!address) {
      throw new NotFoundException({
        message: 'Address not found',
        errorCode: ErrorCodes.CUSTOMER_ADDRESS_NOT_FOUND,
      });
    }

    const serviceArea = await this.requireServiceArea(address.pincode);
    const service = await this.bookingRepository.findActiveService(dto.subServiceId);

    if (!service) {
      throw new NotFoundException({
        message: 'Service not found',
        errorCode: ErrorCodes.SERVICE_NOT_FOUND,
      });
    }

    const scheduledDate = this.parseScheduledDate(dto.scheduledDate, dto.scheduledSlot);

    return { customer, address, serviceArea, service, scheduledDate };
  }

  private async validateCustomer(user: AuthenticatedUser) {
    if (user.role !== Role.CUSTOMER) {
      throw new ForbiddenException({
        message: 'Only customers can create bookings',
        errorCode: ErrorCodes.AUTH_FORBIDDEN,
      });
    }

    const customer = await this.bookingRepository.findCustomerByUserId(user.userId);

    if (!customer) {
      throw new NotFoundException({
        message: 'Customer not found',
        errorCode: ErrorCodes.CUSTOMER_NOT_FOUND,
      });
    }

    return customer;
  }

  private async requireServiceArea(pincode: string) {
    const serviceArea = await this.bookingRepository.findActiveServiceAreaByPincode(pincode);

    if (!serviceArea) {
      throw new BadRequestException({
        message: 'Address pincode is outside active service coverage',
        errorCode: ErrorCodes.SERVICE_AREA_NOT_FOUND,
      });
    }

    return serviceArea;
  }

  async checkTechniciansAvailable(query: CheckTechniciansQueryDto) {
    const serviceArea = await this.requireServiceArea(query.pincode);
    const count = await this.prisma.technician.count({
      where: {
        verificationStatus: 'VERIFIED',
        isAvailable: true,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        serviceAreas: {
          some: {
            serviceAreaId: serviceArea.id,
          },
        },
        specializations: {
          some: {
            subServiceId: query.subServiceId,
          },
        },
      },
    });

    // With a date and slot, the slot must also still be free
    const isSlotFree =
      count > 0 && query.date && query.slot
        ? (await this.getAvailableSlots({ ...query, date: query.date })).includes(query.slot)
        : count > 0;

    return {
      available: isSlotFree,
      count,
    };
  }

  async getAvailableSlots(query: AvailableSlotsQueryDto) {
    const serviceArea = await this.requireServiceArea(query.pincode);

    // 1. Find all active, verified technicians serving this area with this specialization
    const eligibleTechnicians = await this.prisma.technician.findMany({
      where: {
        verificationStatus: 'VERIFIED',
        isAvailable: true,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        serviceAreas: {
          some: {
            serviceAreaId: serviceArea.id,
          },
        },
        specializations: {
          some: {
            subServiceId: query.subServiceId,
          },
        },
      },
      select: { id: true },
    });

    if (eligibleTechnicians.length === 0) {
      return [];
    }

    const techIds = eligibleTechnicians.map((t) => t.id);
    const scheduledDate = new Date(`${query.date}T00:00:00.000Z`);
    const slots = [
      '09:00-11:00',
      '11:00-13:00',
      '13:00-15:00',
      '15:00-17:00',
      '17:00-19:00',
      '19:00-21:00',
    ];

    // 2. Fetch all conflicting bookings on this date for these technicians or in this area
    const bookedJobs = await this.prisma.booking.findMany({
      where: {
        scheduledDate,
        OR: [
          {
            technicianId: { in: techIds },
            status: { in: TECHNICIAN_BUSY_STATUSES },
          },
          {
            subServiceId: query.subServiceId,
            address: { pincode: query.pincode },
            technicianId: null,
            status: {
              in: [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED],
            },
          },
        ],
      },
      select: { technicianId: true, scheduledSlot: true },
    });

    // 3. Fetch all active DRAFT bookings holding slots on this date and verify with Redis
    const draftCreatedAfter = new Date(Date.now() - DRAFT_TTL_SECONDS * 1000);
    const candidateDrafts = await this.prisma.booking.findMany({
      where: {
        subServiceId: query.subServiceId,
        scheduledDate,
        status: BookingStatus.DRAFT,
        createdAt: { gte: draftCreatedAfter },
        address: { pincode: query.pincode },
      },
      select: { id: true, scheduledSlot: true },
    });

    const activeDrafts: typeof candidateDrafts = [];
    for (const draft of candidateDrafts) {
      const isAlive = await this.bookingLockService.isDraftActive(draft.id);
      if (isAlive) {
        activeDrafts.push(draft);
      }
    }

    const availableSlots: string[] = [];

    for (const slot of slots) {
      const [startHour, startMinute] = slot.split('-')[0].split(':').map(Number);
      const formattedHour = String(startHour).padStart(2, '0');
      const formattedMinute = String(startMinute).padStart(2, '0');
      const slotTime = new Date(`${query.date}T${formattedHour}:${formattedMinute}:00.000+05:30`);

      // Skip past slots for today (with 1-hour buffer)
      if (slotTime.getTime() < Date.now() + 60 * 60 * 1000) {
        continue;
      }

      // Count technicians committed to this slot
      const jobsInSlot = bookedJobs.filter((b) => slotsOverlap(b.scheduledSlot, slot));
      const busyTechnicians = new Set(
        jobsInSlot.filter((b) => b.technicianId).map((b) => b.technicianId),
      ).size;
      const unassignedCount = jobsInSlot.filter((b) => !b.technicianId).length;
      const bookedCount = busyTechnicians + unassignedCount;
      // Count active unexpired drafts currently holding this slot
      const heldDraftCount = activeDrafts.filter((d) => d.scheduledSlot === slot).length;

      const remainingCapacity = techIds.length - (bookedCount + heldDraftCount);
      if (remainingCapacity > 0) {
        availableSlots.push(slot);
      }
    }

    return availableSlots;
  }

  async cancelDraft(user: AuthenticatedUser, bookingId: string) {
    const customer = await this.validateCustomer(user);
    const draft = await this.prisma.booking.findFirst({
      where: {
        id: bookingId,
        customerId: customer.id,
        status: { in: [BookingStatus.DRAFT, BookingStatus.PENDING_PAYMENT] },
      },
    });

    if (!draft) {
      return { message: 'Draft booking not found or already inactive' };
    }

    await this.prisma.booking.update({
      where: { id: draft.id },
      data: {
        status: BookingStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelReason: 'User exited checkout / cancelled draft',
        cancelledBy: 'CUSTOMER',
      },
    });

    await this.bookingLockService.clearDraftExpiry(bookingId);
    await this.bookingQueryCacheService.invalidate();

    return { message: 'Draft booking cancelled and slot released successfully' };
  }

  private async ensureSlotAvailable(
    serviceAreaId: string,
    subServiceId: string,
    addressId: string,
    scheduledDate: Date,
    scheduledSlot: string,
    excludeBookingId?: string,
  ) {
    // 1. Check if the customer's address is already booked
    const conflicts = await this.bookingRepository.countSlotConflicts({
      addressId,
      scheduledDate,
      scheduledSlot,
      draftCreatedAfter: new Date(Date.now() - DRAFT_TTL_SECONDS * 1000),
      excludeBookingId,
    });

    if (conflicts > 0) {
      throw new ConflictException({
        message: 'You already have a booking at this time',
        errorCode: ErrorCodes.BOOKING_SLOT_UNAVAILABLE,
      });
    }

    // 2. Check if the system has capacity
    const capacity = await this.bookingRepository.countServiceCapacity(
      serviceAreaId,
      subServiceId,
      scheduledDate,
      scheduledSlot,
    );
    if (capacity === 0) {
      throw new ConflictException({
        message: 'No technicians are available in your area at this time',
        errorCode: ErrorCodes.BOOKING_SLOT_UNAVAILABLE,
      });
    }

    const activeBookings = await this.bookingRepository.countSlotBookings(
      serviceAreaId,
      subServiceId,
      scheduledDate,
      scheduledSlot,
      new Date(Date.now() - DRAFT_TTL_SECONDS * 1000),
      excludeBookingId,
    );

    if (activeBookings >= capacity) {
      throw new ConflictException({
        message: 'Selected slot is no longer available',
        errorCode: ErrorCodes.BOOKING_SLOT_UNAVAILABLE,
      });
    }
  }

  private parseScheduledDate(scheduledDate: string, scheduledSlot: string) {
    const [startTime] = scheduledSlot.split('-');
    // Parse in Indian Standard Time (+05:30)
    const date = new Date(`${scheduledDate}T${startTime}:00.000+05:30`);

    if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
      throw new BadRequestException({
        message: 'Scheduled slot must be in the future',
        errorCode: ErrorCodes.BOOKING_SLOT_UNAVAILABLE,
      });
    }

    return new Date(`${scheduledDate}T00:00:00.000Z`);
  }

  private buildSummary(
    dto: CreateBookingDto,
    context: Awaited<ReturnType<BookingService['validateCreationContext']>>,
  ) {
    return {
      service: {
        id: context.service.id,
        name: context.service.name,
        category: context.service.category.name,
        basePrice: Number(context.service.basePrice),
        estimatedDurationMins: context.service.estimatedDurationMins,
      },
      address: {
        id: context.address.id,
        label: context.address.label,
        line1: context.address.line1,
        city: context.address.city,
        state: context.address.state,
        pincode: context.address.pincode,
      },
      serviceArea: {
        id: context.serviceArea.id,
        name: context.serviceArea.name,
        pincode: context.serviceArea.pincode,
      },
      schedule: {
        date: dto.scheduledDate,
        slot: dto.scheduledSlot,
      },
      pricing: {
        subtotal: Number(context.service.basePrice),
        total: Number(context.service.basePrice),
        currency: 'INR',
      },
      description: dto.description,
    };
  }

  private slotLockKey(addressId: string, scheduledDate: Date, scheduledSlot: string) {
    return `${addressId}:${scheduledDate.toISOString().slice(0, 10)}:${scheduledSlot}`;
  }
}
