import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/config/theme/app_colors.dart';
import '../../../../core/error/error_message.dart';
import '../../../../core/widgets/automation_id.dart';
import '../../../../core/widgets/fixhub_snackbar.dart';
import '../providers/booking_provider.dart';

/// Gives the customer a new start or completion code, for example when it has expired.
class RenewOtpButton extends ConsumerStatefulWidget {
  const RenewOtpButton({super.key, required this.bookingId, this.expiresAt});

  final String bookingId;
  final DateTime? expiresAt;

  @override
  ConsumerState<RenewOtpButton> createState() => _RenewOtpButtonState();
}

class _RenewOtpButtonState extends ConsumerState<RenewOtpButton> {
  bool _isLoading = false;

  Future<void> _renew() async {
    setState(() => _isLoading = true);
    try {
      await ref.read(bookingActionProvider.notifier).renewOtp(widget.bookingId);
      if (mounted) {
        FixHubSnackbar.success(context, 'You have a new code. The old one no longer works.');
      }
    } catch (e) {
      if (mounted) {
        FixHubSnackbar.error(
          context,
          friendlyErrorMessage(e, fallback: 'Could not get a new code. Please try again.'),
        );
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final isExpired = widget.expiresAt?.isBefore(DateTime.now()) ?? false;
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (isExpired)
          const Flexible(
            child: Text(
              'This code has expired.',
              style: TextStyle(color: AppColors.error, fontWeight: FontWeight.w600),
            ),
          ),
        AutomationId(
          id: 'customer_renew_otp_btn',
          child: TextButton(
            onPressed: _isLoading ? null : _renew,
            child: Text(_isLoading ? 'Please wait...' : 'Get new code'),
          ),
        ),
      ],
    );
  }
}
