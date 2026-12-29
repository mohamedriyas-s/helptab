import 'dart:convert';

import 'package:razorpay_flutter/razorpay_flutter.dart';

/// What to tell the customer when a Razorpay payment did not go through.
String paymentFailureMessage(int? code, String? message, Map<dynamic, dynamic>? error) {
  final details = _details(error) ?? _details(_tryJson(message));
  if (code == Razorpay.PAYMENT_CANCELLED || details?['reason'] == 'payment_cancelled') {
    return 'Payment was cancelled. Please tap Retry Payment to try again.';
  }
  if (code == Razorpay.NETWORK_ERROR) {
    return 'No internet connection. Please check your network and try again.';
  }
  for (final text in [details?['description'], if (_tryJson(message) == null) message]) {
    final reason = text?.toString().trim() ?? '';
    if (reason.isNotEmpty && !const {'undefined', 'null'}.contains(reason.toLowerCase())) {
      return reason;
    }
  }
  return 'Payment failed. Please try again.';
}

Map<dynamic, dynamic>? _details(Map<dynamic, dynamic>? error) =>
    error?['error'] is Map ? error!['error'] as Map : error;

Map<dynamic, dynamic>? _tryJson(String? text) {
  try {
    final value = jsonDecode(text ?? '');
    return value is Map ? value : null;
  } catch (_) {
    return null;
  }
}
