import 'package:fixhub_customer/core/utils/payment_error.dart';
import 'package:fixhub_customer/features/booking/data/models/booking_model.dart';
import 'package:fixhub_customer/features/booking/data/models/time_slot_model.dart';
import 'package:fixhub_customer/features/booking/data/models/video_upload_job.dart';
import 'package:fixhub_customer/features/booking/presentation/providers/booking_flow_provider.dart';
import 'package:fixhub_customer/features/notifications/domain/notification_route.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:razorpay_flutter/razorpay_flutter.dart';

BookingModel booking(Map<String, dynamic> values) => BookingModel.fromJson({
      'id': 'b1',
      'bookingNumber': 'FH-20261229-0001',
      'customerId': 'c1',
      'subServiceId': 's1',
      'addressId': 'a1',
      'status': 'IN_PROGRESS',
      'scheduledDate': '2026-12-29T00:00:00.000Z',
      'scheduledSlot': '09:00-11:00',
      'totalAmount': '348',
      'platformFee': '49',
      'payment': {'id': 'p1', 'status': 'CAPTURED'},
      ...values,
    });

void main() {
  group('booking money', () {
    test('paid booking without an extra charge', () {
      final b = booking({});
      expect(b.baseServicePrice, 299);
      expect(b.amountPaid, 348);
      expect(b.amountDue, 0);
      expect(b.paymentStatus, 'PAID');
    });

    test('an approved extra charge is owed before the final bill', () {
      final b = booking({'approvedAdditionalAmount': '50'});
      expect(b.isExtraChargePaid, isFalse);
      expect(b.grandTotal, 398);
      expect(b.amountPaid, 348);
      expect(b.amountDue, 50);
      expect(b.paymentStatus, 'PENDING');
    });

    test('the final bill holds the extra charge in the total', () {
      final open = booking({
        'status': 'PENDING_COLLECTION',
        'totalAmount': '398',
        'approvedAdditionalAmount': '50',
        'finalAdditionalAmount': '50',
      });
      expect(open.baseServicePrice, 299);
      expect(open.grandTotal, 398);
      expect(open.amountDue, 50);

      final paid = booking({
        'status': 'COMPLETED',
        'totalAmount': '398',
        'finalAdditionalAmount': '50',
        'extraChargePaidAt': '2026-12-29T10:00:00.000Z',
      });
      expect(paid.amountPaid, 398);
      expect(paid.amountDue, 0);
      expect(paid.paymentStatus, 'PAID');
    });

    test('a final bill of zero replaces the approved charge', () {
      final b = booking({'approvedAdditionalAmount': '50', 'finalAdditionalAmount': '0'});
      expect(b.amountDue, 0);
    });

    test('an unpaid booking is not shown as paid, a cancelled one owes nothing', () {
      final open = booking({'status': 'PENDING_PAYMENT', 'payment': null});
      expect(open.amountPaid, 0);
      expect(open.amountDue, 348);
      expect(open.paymentStatus, 'PENDING');
      expect(booking({'status': 'CANCELLED', 'payment': null}).amountDue, 0);
    });

    test('formats rupees', () {
      expect(formatRupees(250), '₹250');
      expect(formatRupees(99.5), '₹99.50');
    });
  });

  test('can be rated once the technician has finished', () {
    final technician = {'id': 't1'};
    expect(booking({'technician': technician}).canBeRated, isFalse);
    for (final status in ['COMPLETED', 'PENDING_COLLECTION']) {
      expect(booking({'technician': technician, 'status': status}).canBeRated, isTrue);
      expect(
        booking({
          'technician': technician,
          'status': status,
          'review': {'rating': 5},
        }).canBeRated,
        isFalse,
      );
    }
  });

  test('a slot is sent to the server in 24 hour format', () {
    final slot = BookingFlowNotifier.apiSlot(
      TimeSlotModel(date: DateTime(2026, 12, 30), startTime: '11:00 AM', endTime: '1:00 PM', isAvailable: true),
    );
    expect(slot, (date: '2026-12-30', slot: '11:00-13:00'));
  });

  test('videos longer than 60 seconds are refused', () {
    expect(videoLengthProblem(60040), isNull);
    expect(videoLengthProblem(61000), contains('60 seconds'));
    expect(videoLengthProblem(null), contains('Could not read'));
  });

  test('a saved video upload can be read again', () {
    const job = VideoUploadJob(
      bookingId: 'b1',
      path: '/videos/b1.mp4',
      durationSeconds: 20,
      step: VideoUploadStep.uploading,
      isCompressed: true,
      taskId: 't1',
      uploadUrl: 'https://example.com/v?x=1',
    );
    expect(VideoUploadJob.fromJson(job.toJson()).toJson(), job.toJson());
  });

  test('payment failure messages', () {
    expect(paymentFailureMessage(Razorpay.PAYMENT_CANCELLED, 'undefined', null), contains('cancelled'));
    expect(paymentFailureMessage(Razorpay.NETWORK_ERROR, null, null), contains('internet'));
    expect(paymentFailureMessage(1, 'undefined', null), 'Payment failed. Please try again.');
    expect(
      paymentFailureMessage(1, '{"error":{"description":"Card declined"}}', null),
      'Card declined',
    );
    expect(
      paymentFailureMessage(1, null, {'reason': 'payment_cancelled'}),
      contains('cancelled'),
    );
  });

  test('notifications open the right screen', () {
    expect(notificationRoute(null), isNull);
    expect(notificationRoute({'screen': 'home'}), isNull);
    expect(notificationRoute({'bookingId': 'b1', 'screen': 'rating'}), '/rate-service/b1');
    expect(
      notificationRoute({
        'payload': {'bookingId': 'b1', 'screen': 'payment_retry'},
      }),
      '/booking-detail/b1',
    );
  });
}
