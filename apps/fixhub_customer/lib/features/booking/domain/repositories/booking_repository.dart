import '../../data/models/booking_model.dart';

typedef BookingPage = ({List<BookingModel> items, bool hasNextPage, int total});

abstract class BookingRepository {
  Future<List<BookingModel>> getActiveBookings();
  Future<BookingPage> getBookingHistory({int page = 1, int limit = 10, String? status});
  Future<BookingModel> getBooking(String id);
  Future<BookingModel> createDraft(Map<String, dynamic> payload);
  Future<BookingModel> createBooking(Map<String, dynamic> payload);
  Future<BookingModel> confirmBooking(String id, Map<String, dynamic> payload);
  Future<BookingModel> cancelBooking(String id, String reason);
  Future<Map<String, dynamic>> createPaymentOrder(String bookingId);
  Future<Map<String, dynamic>> verifyPayment(Map<String, dynamic> payload);
  Future<List<String>> getAvailableSlots(String subServiceId, String pincode, String date);
  Future<bool> checkTechniciansAvailable(
    String subServiceId,
    String pincode, {
    required String date,
    required String slot,
  });
  Future<void> cancelDraft(String bookingId);
  Future<BookingModel> updateIssueDetails(String bookingId, {String? description});
  Future<void> deleteBookingMedia(String bookingId, String mediaId);
}
