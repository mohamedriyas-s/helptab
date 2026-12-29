import 'package:json_annotation/json_annotation.dart';
import '../../../../core/widgets/fixhub_status_chip.dart';
import 'address_model.dart';
import 'booking_timeline_model.dart';

part 'booking_model.g.dart';

@JsonSerializable()
class BookingModel {
  const BookingModel({
    required this.id,
    required this.bookingNumber,
    required this.customerId,
    this.technicianId,
    required this.subServiceId,
    required this.addressId,
    required this.status,
    required this.scheduledDate,
    required this.scheduledSlot,
    this.description,
    this.issueTags = const [],
    this.contactNumber,
    required this.totalAmount,
    this.platformFee = 0.0,
    this.notes,
    this.revisedAmount,
    this.additionalAmount,
    this.approvedAdditionalAmount,
    this.priceRevisionDescription,
    this.priceRevisionNote,
    this.completedAt,
    this.cancelledAt,
    this.cancelledBy,
    this.cancelReason,
    this.failedAt,
    this.failureReason,
    this.startOtp,
    this.appealedAmount,
    this.finalAdditionalAmount,
    this.extraChargePaymentMethod,
    this.extraChargePaidAt,
    this.completionOtp,
    this.slotDepartureAt,
    this.isPendingDelay,
    this.address,
    this.subService,
    this.technician,
    this.review,
    this.payment,
    this.additionalPayment,
    this.startOtpExpiresAt,
    this.completionOtpExpiresAt,
    this.timeline = const [],
    this.media = const [],
  });

  final String id;
  final String bookingNumber;
  final String customerId;
  final String? technicianId;
  final String subServiceId;
  final String addressId;
  final String status;
  final DateTime scheduledDate;
  final String scheduledSlot;
  final String? description;
  final List<String> issueTags;
  final String? contactNumber;
  @JsonKey(fromJson: _parseDouble)
  final double totalAmount;
  @JsonKey(fromJson: _parseDouble)
  final double platformFee;
  final String? notes;
  @JsonKey(fromJson: _parseNullableDouble)
  final double? revisedAmount;
  @JsonKey(fromJson: _parseNullableDouble)
  final double? additionalAmount;
  @JsonKey(fromJson: _parseNullableDouble)
  final double? approvedAdditionalAmount;
  final String? priceRevisionDescription;
  final String? priceRevisionNote;
  final DateTime? completedAt;
  final DateTime? cancelledAt;
  final String? cancelledBy;
  final String? cancelReason;
  final DateTime? failedAt;
  final String? failureReason;
  final String? startOtp;
  @JsonKey(fromJson: _parseNullableDouble)
  final double? appealedAmount;
  @JsonKey(fromJson: _parseNullableDouble)
  final double? finalAdditionalAmount;
  final String? extraChargePaymentMethod;
  final DateTime? extraChargePaidAt;
  final String? completionOtp;
  final DateTime? slotDepartureAt;
  final bool? isPendingDelay;

  // Relations
  final AddressModel? address;
  final Map<String, dynamic>? subService;
  final Map<String, dynamic>? technician;
  final Map<String, dynamic>? review;
  /// The payment of the booking itself.
  final Map<String, dynamic>? payment;

  /// The payment of the extra charge.
  final Map<String, dynamic>? additionalPayment;
  final DateTime? startOtpExpiresAt;
  final DateTime? completionOtpExpiresAt;
  final List<BookingTimelineModel> timeline;
  final List<Map<String, dynamic>> media;

  List<Map<String, dynamic>> get beforeServiceMedia =>
      media.where((m) => m['uploadPhase'] == 'BEFORE_SERVICE').toList();

  factory BookingModel.fromJson(Map<String, dynamic> json) =>
      _$BookingModelFromJson(json);

  Map<String, dynamic> toJson() => _$BookingModelToJson(this);

  // ── Money ─────────────────────────────────────────────────────
  // totalAmount is base price + platform fee, and also holds the extra charge
  // once the technician has sent the final bill.

  bool get hasFinalBill => finalAdditionalAmount != null;

  /// The extra charge: from the final bill, or before that what the customer approved.
  double get extraCharge =>
      (hasFinalBill ? finalAdditionalAmount : approvedAdditionalAmount) ?? 0;

  /// Base price and platform fee, paid with the booking.
  double get bookedAmount => totalAmount - (finalAdditionalAmount ?? 0);

  double get baseServicePrice => bookedAmount - platformFee;

  double get grandTotal => bookedAmount + extraCharge;

  bool get isBookingPaid => _bookingPaymentStatus == 'PAID';

  /// True when there is no extra charge or the customer has paid it.
  bool get isExtraChargePaid => extraCharge <= 0 || extraChargePaidAt != null;

  double get amountPaid =>
      (isBookingPaid ? bookedAmount : 0) +
      (extraChargePaidAt != null ? extraCharge : 0);

  double get amountDue {
    final isClosed = statusType == BookingStatusType.cancelled ||
        statusType == BookingStatusType.failed;
    return isClosed ? 0 : grandTotal - amountPaid;
  }

  String get _bookingPaymentStatus {
    final value = payment?['status']?.toString().toUpperCase() ?? 'PENDING';
    return value == 'CAPTURED' ? 'PAID' : value;
  }

  /// PAID only when the customer owes nothing.
  String get paymentStatus =>
      isBookingPaid && amountDue > 0 ? 'PENDING' : _bookingPaymentStatus;

  bool get canBeRated =>
      review == null &&
      technician != null &&
      (status == 'COMPLETED' || isPendingCollection);

  BookingStatusType get statusType {
    switch (status.toUpperCase()) {
      case 'DRAFT':
        return BookingStatusType.pending;
      case 'PENDING_PAYMENT':
        return BookingStatusType.pending;
      case 'CONFIRMED':
        return BookingStatusType.confirmed;
      case 'ASSIGNED':
        return BookingStatusType.assigned;
      case 'ACCEPTED':
        return BookingStatusType.assigned;
      case 'EN_ROUTE':
        return BookingStatusType.enRoute;
      case 'ARRIVED':
        return BookingStatusType.arrived;
      case 'IN_PROGRESS':
        return BookingStatusType.inProgress;
      case 'PRICE_REVISION_PENDING':
        return BookingStatusType.inProgress; // Show as in-progress visually
      case 'AWAITING_COMPLETION_VERIFICATION':
        return BookingStatusType.inProgress;
      case 'PENDING_COLLECTION':
        return BookingStatusType.inProgress;
      case 'COMPLETED':
        return BookingStatusType.completed;
      case 'CANCELLED':
        return BookingStatusType.cancelled;
      case 'FAILED':
        return BookingStatusType.failed;
      default:
        return BookingStatusType.pending;
    }
  }

  String get displayStatus {
    switch (status.toUpperCase()) {
      case 'PRICE_REVISION_PENDING': return 'Approval Needed';
      case 'AWAITING_COMPLETION_VERIFICATION': return 'Awaiting Code';
      case 'PENDING_COLLECTION': return 'Pending Collection';
    }
    switch (statusType) {
      case BookingStatusType.pending: return 'Pending';
      case BookingStatusType.confirmed: return 'Confirmed';
      case BookingStatusType.assigned: return 'Assigned';
      case BookingStatusType.enRoute: return 'On the way';
      case BookingStatusType.arrived: return 'Arrived';
      case BookingStatusType.inProgress: return 'In Progress';
      case BookingStatusType.completed: return 'Completed';
      case BookingStatusType.cancelled: return 'Cancelled';
      case BookingStatusType.failed: return 'Failed';
    }
  }

  bool get isAwaitingVerification => status == 'AWAITING_COMPLETION_VERIFICATION';
  bool get isPendingCollection => status == 'PENDING_COLLECTION';
}

/// 250 -> "₹250", 99.5 -> "₹99.50"
String formatRupees(num amount) =>
    '₹${amount.toStringAsFixed(amount == amount.roundToDouble() ? 0 : 2)}';

double _parseDouble(dynamic value) {
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value) ?? 0.0;
  return 0.0;
}

double? _parseNullableDouble(dynamic value) {
  if (value == null) return null;
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value);
  return null;
}
