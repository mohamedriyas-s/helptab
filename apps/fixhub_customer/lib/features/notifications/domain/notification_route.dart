import '../../../core/router/route_names.dart';

/// The screen that a notification opens, or null when it has none.
String? notificationRoute(Map<dynamic, dynamic>? data) {
  final payload = data?['payload'] is Map ? data!['payload'] as Map : data;
  final bookingId = payload?['bookingId']?.toString() ?? '';
  if (bookingId.isEmpty) return null;
  return payload?['screen'] == 'rating'
      ? RouteNames.rateService(bookingId)
      : RouteNames.bookingDetail(bookingId);
}
