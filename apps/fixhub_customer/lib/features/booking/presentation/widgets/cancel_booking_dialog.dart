import 'package:flutter/material.dart';

import '../../../../core/config/theme/app_colors.dart';
import '../../../../core/widgets/automation_id.dart';

const _reasons = [
  'I no longer need the service',
  'Booked by mistake',
  'The date or time does not suit me',
  'I found another technician',
  'It takes too long',
  'Other reason',
];

/// Asks why the booking is cancelled. Returns the reason, or null to keep the booking.
Future<String?> showCancelBookingDialog(BuildContext context) {
  var selected = _reasons.first;
  return showDialog<String>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setState) => AlertDialog(
        title: const Text('Cancel Booking'),
        contentPadding: const EdgeInsets.symmetric(vertical: 16),
        content: SingleChildScrollView(
          child: RadioGroup<String>(
            groupValue: selected,
            onChanged: (reason) => setState(() => selected = reason ?? selected),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 24),
                  child: Text('Why do you want to cancel this booking?'),
                ),
                for (final reason in _reasons)
                  RadioListTile<String>(value: reason, title: Text(reason)),
              ],
            ),
          ),
        ),
        actions: [
          AutomationId(
            id: 'customer_booking_cancel_no_btn',
            child: TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('No'),
            ),
          ),
          AutomationId(
            id: 'customer_booking_cancel_yes_btn',
            child: TextButton(
              onPressed: () => Navigator.pop(ctx, selected),
              child: const Text('Yes, Cancel', style: TextStyle(color: AppColors.error)),
            ),
          ),
        ],
      ),
    ),
  );
}
