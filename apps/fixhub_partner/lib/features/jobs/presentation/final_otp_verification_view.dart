import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/config/theme/app_colors.dart';
import '../../../core/config/theme/app_radius.dart';
import '../../../core/config/theme/app_spacing.dart';
import '../../../core/error/error_message.dart';
import '../../../core/widgets/fp_button.dart';
import '../../../core/widgets/fp_card.dart';
import '../domain/job_models.dart';
import 'job_info_sections.dart';
import 'job_provider.dart';
import 'enroute_provider.dart';
import '../../../core/services/tracking_socket_service.dart';
import '../../../core/storage/local_storage.dart';

/// Sticky Completion Verification & OTP view for technician.
///
/// Displayed whenever a job is in [AWAITING_COMPLETION_VERIFICATION]
/// or [PENDING_COLLECTION].
class FinalOtpVerificationView extends ConsumerStatefulWidget {
  final Job job;

  const FinalOtpVerificationView({super.key, required this.job});

  @override
  ConsumerState<FinalOtpVerificationView> createState() =>
      _FinalOtpVerificationViewState();
}

class _FinalOtpVerificationViewState
    extends ConsumerState<FinalOtpVerificationView> {
  final _otpCtrl = TextEditingController();
  bool _isVerifying = false;
  bool _isRefreshing = false;
  bool _isBusy = false;
  String? _errorText;
  Timer? _pollTimer;
  StreamSubscription<Map<String, dynamic>>? _statusSub;
  TrackingSocketService? _socketService;

  @override
  void initState() {
    super.initState();
    _initSocket();
    _syncPolling();
  }

  Future<void> _initSocket() async {
    final token = await ref.read(localStorageProvider).getAccessToken();
    if (token == null || !mounted) return;

    final socketService = ref.read(trackingSocketServiceProvider);
    _socketService = socketService;
    socketService.joinBooking(widget.job.id);
    socketService.connect(token, onConnected: () {
      socketService.joinBooking(widget.job.id);
    });

    _statusSub?.cancel();
    _statusSub = socketService.statusUpdates.listen((data) {
      if (mounted && data['bookingId'] == widget.job.id) {
        _refreshPaymentStatus(silent: true);
      }
    });
  }

  @override
  void didUpdateWidget(covariant FinalOtpVerificationView oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncPolling();
  }

  void _syncPolling() {
    if (widget.job.isExtraChargePaid) {
      _pollTimer?.cancel();
      _pollTimer = null;
    } else if (_pollTimer == null) {
      _pollTimer = Timer.periodic(
        const Duration(seconds: 3),
        (_) => _refreshPaymentStatus(silent: true),
      );
    }
  }

  Future<void> _refreshPaymentStatus({bool silent = false}) async {
    if (!silent && mounted) setState(() => _isRefreshing = true);
    try {
      ref.invalidate(jobDetailsProvider(widget.job.id));
      ref.invalidate(activeJobProvider);
      await ref.read(jobDetailsProvider(widget.job.id).future);
    } catch (_) {
      // Ignore transient polling errors
    } finally {
      if (!silent && mounted) setState(() => _isRefreshing = false);
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _statusSub?.cancel();
    _socketService?.leaveBooking(widget.job.id);
    _otpCtrl.dispose();
    super.dispose();
  }

  Future<void> _verifyOtp() async {
    final otp = _otpCtrl.text.trim();
    if (otp.isEmpty || otp.length != 4) {
      setState(() => _errorText = 'Please enter the 4-digit customer OTP');
      return;
    }

    setState(() {
      _isVerifying = true;
      _errorText = null;
    });

    try {
      await ref
          .read(activeJobProvider.notifier)
          .verifyCompletionOtp(widget.job.id, otp);

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Job successfully completed! 🎉'),
            backgroundColor: AppColors.success,
          ),
        );
        context.pop(); // return to jobs list
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          // The server says whether the code is wrong, expired or blocked;
          // without a connection the code was never checked.
          _errorText = friendlyErrorMessage(
            e,
            fallback: 'Could not check the OTP. Please try again.',
          );
        });
      }
    } finally {
      if (mounted) setState(() => _isVerifying = false);
    }
  }

  void _showMessage(String text, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(text),
        backgroundColor: isError ? AppColors.error : AppColors.success,
      ),
    );
  }

  /// Runs [action] once at a time. Returns false when it failed.
  Future<bool> _run(Future<void> Function() action) async {
    if (_isBusy) return false;
    setState(() => _isBusy = true);
    try {
      await action();
      return true;
    } catch (e) {
      _showMessage(friendlyErrorMessage(e), isError: true);
      return false;
    } finally {
      if (mounted) setState(() => _isBusy = false);
    }
  }

  Future<bool> _confirm({
    required String title,
    required String message,
    required String idPrefix,
  }) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: AppColors.surface,
        shape: const RoundedRectangleBorder(borderRadius: AppRadius.dialog),
        title: Text(title),
        content: Text(
          message,
          style: const TextStyle(fontSize: 14, color: AppColors.textSecondary),
        ),
        actions: [
          Semantics(
            identifier: '${idPrefix}_no_btn',
            child: TextButton(
              key: ValueKey('${idPrefix}_no_btn'),
              onPressed: () => Navigator.pop(c, false),
              child: const Text(
                'No',
                style: TextStyle(color: AppColors.textSecondary),
              ),
            ),
          ),
          Semantics(
            identifier: '${idPrefix}_yes_btn',
            child: ElevatedButton(
              key: ValueKey('${idPrefix}_yes_btn'),
              onPressed: () => Navigator.pop(c, true),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.primary,
                foregroundColor: AppColors.textOnPrimary,
                shape: const RoundedRectangleBorder(
                  borderRadius: AppRadius.button,
                ),
              ),
              child: const Text('Yes'),
            ),
          ),
        ],
      ),
    );
    return confirmed == true && mounted;
  }

  Future<void> _collectCash() async {
    final amount = widget.job.amountDue.toStringAsFixed(0);
    final confirmed = await _confirm(
      title: 'Do you confirm you received the cash?',
      message: 'Only choose Yes if the customer gave you ₹$amount in cash.',
      idPrefix: 'partner_collect_cash',
    );
    if (!confirmed) return;
    final notifier = ref.read(activeJobProvider.notifier);
    if (await _run(() => notifier.collectCash(widget.job.id))) {
      _showMessage('Cash saved. Now ask the customer for the Completion OTP.');
    }
  }

  Future<void> _requestPayment() async {
    final notifier = ref.read(activeJobProvider.notifier);
    if (await _run(() => notifier.requestPayment(widget.job.id))) {
      _showMessage('Payment request sent to the customer.');
    }
  }

  Future<void> _leaveUnpaid() async {
    final amount = widget.job.amountDue.toStringAsFixed(0);
    final confirmed = await _confirm(
      title: 'Leave with payment pending?',
      message:
          '₹$amount is not paid yet. The job stays in My Jobs until the customer pays online or you collect the cash.',
      idPrefix: 'partner_leave_unpaid',
    );
    if (!confirmed) return;
    final notifier = ref.read(activeJobProvider.notifier);
    if (await _run(() => notifier.leaveUnpaid(widget.job.id)) && mounted) {
      _showMessage('Payment is pending. You can take your next job.');
      context.canPop() ? context.pop() : context.go('/jobs');
    }
  }

  @override
  Widget build(BuildContext context) {
    final isPaid = widget.job.isExtraChargePaid;
    final extraAmount = widget.job.finalAdditionalAmount ?? 0.0;

    return SingleChildScrollView(
      padding: const EdgeInsets.all(AppSpacing.screenPadding),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Status Banner Card
          Container(
            padding: const EdgeInsets.all(AppSpacing.cardPadding),
            decoration: BoxDecoration(
              color: isPaid
                  ? AppColors.success.withValues(alpha: 0.1)
                  : AppColors.warning.withValues(alpha: 0.1),
              borderRadius: AppRadius.card,
              border: Border.all(
                color: isPaid ? AppColors.success : AppColors.warning,
                width: 1,
              ),
            ),
            child: Row(
              children: [
                Icon(
                  isPaid ? Icons.check_circle_rounded : Icons.pending_rounded,
                  color: isPaid ? AppColors.success : AppColors.warning,
                  size: 28,
                ),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        isPaid
                            ? 'Ready for Final OTP'
                            : 'Waiting for Customer Payment',
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 16,
                          color: AppColors.textPrimary,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        isPaid
                            ? 'Payment settled. Customer has their Completion OTP.'
                            : 'Waiting for customer to pay ₹${extraAmount.toStringAsFixed(0)} online.',
                        style: const TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondary,
                        ),
                      ),
                    ],
                  ),
                ),
                if (!isPaid)
                  Semantics(
                    identifier: 'partner_final_otp_refresh_icon_btn',
                    child: IconButton(
                      key: const ValueKey('partner_final_otp_refresh_icon_btn'),
                      onPressed: _isRefreshing ? null : () => _refreshPaymentStatus(),
                      tooltip: 'Check Payment Status',
                      icon: _isRefreshing
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.refresh_rounded, color: AppColors.warning),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.lg),

          // Bill Summary Card
          FpCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Final Bill Summary',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: AppSpacing.md),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Base Service (Paid)', style: TextStyle(color: AppColors.textSecondary)),
                    Text('₹${(widget.job.baseServicePrice).toStringAsFixed(0)}'),
                  ],
                ),
                if (widget.job.platformFee > 0) ...[
                  const SizedBox(height: AppSpacing.xs),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Platform Fee', style: TextStyle(color: AppColors.textSecondary)),
                      Text('₹${widget.job.platformFee.toStringAsFixed(0)}'),
                    ],
                  ),
                ],
                const SizedBox(height: AppSpacing.xs),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Additional Charge (${widget.job.extraChargePaymentMethod ?? "ONLINE"})',
                      style: const TextStyle(color: AppColors.textSecondary),
                    ),
                    Text(
                      '₹${extraAmount.toStringAsFixed(0)}',
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
                const Divider(height: AppSpacing.lg, color: AppColors.border),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Total Job Amount', style: TextStyle(fontWeight: FontWeight.w700)),
                    Text(
                      '₹${((widget.job.baseServicePrice) + widget.job.platformFee + extraAmount).toStringAsFixed(0)}',
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.xl),

          // Enter Completion OTP Section
          Text(
            'Enter Customer Completion OTP',
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            isPaid
                ? 'Ask the customer for the 4-digit OTP from their app to close this booking.'
                : 'OTP will unlock on the customer\'s app once online payment is completed.',
            style: const TextStyle(fontSize: 13, color: AppColors.textSecondary),
          ),
          const SizedBox(height: AppSpacing.md),

          Semantics(
            identifier: 'partner_final_otp_input',
            child: TextField(
              key: const ValueKey('partner_final_otp_input'),
              controller: _otpCtrl,
            keyboardType: TextInputType.number,
            maxLength: 4,
            enabled: isPaid,
            style: const TextStyle(fontSize: 22, letterSpacing: 8, fontWeight: FontWeight.bold),
            textAlign: TextAlign.center,
            decoration: InputDecoration(
              counterText: '',
              hintText: '• • • •',
              hintStyle: const TextStyle(letterSpacing: 4, color: AppColors.textDisabled),
              filled: true,
              fillColor: isPaid ? AppColors.surface : AppColors.surfaceVariant,
              errorText: _errorText,
              border: const OutlineInputBorder(
                borderRadius: AppRadius.input,
                borderSide: BorderSide(color: AppColors.border),
              ),
              focusedBorder: const OutlineInputBorder(
                borderRadius: AppRadius.input,
                borderSide: BorderSide(color: AppColors.primary, width: 1.5),
              ),
            ),
          ),
          ),
          const SizedBox(height: AppSpacing.lg),

          FpButton(
            automationId: 'partner_final_otp_verify_btn',
            label: '✅ Verify OTP & Complete Job',
            isLoading: _isVerifying,
            onPressed: isPaid && !_isVerifying ? _verifyOtp : null,
          ),

          if (!isPaid) ...[
            const SizedBox(height: AppSpacing.md),
            FpButton(
              automationId: 'partner_final_otp_refresh_btn',
              label: _isRefreshing ? 'Checking Payment...' : '↻ Refresh Payment Status',
              variant: FpButtonVariant.secondary,
              isLoading: _isRefreshing,
              onPressed: _isRefreshing ? null : () => _refreshPaymentStatus(),
            ),
            const SizedBox(height: AppSpacing.md),
            FpButton(
              automationId: 'partner_final_otp_request_payment_btn',
              label: 'Send Payment Request Again',
              variant: FpButtonVariant.secondary,
              onPressed: _isBusy ? null : _requestPayment,
            ),
            const SizedBox(height: AppSpacing.md),
            Center(
              child: Semantics(
                identifier: 'partner_final_otp_cash_received_btn',
                child: TextButton(
                  key: const ValueKey('partner_final_otp_cash_received_btn'),
                  onPressed: _isBusy ? null : _collectCash,
                  child: const Text(
                    'I received the real cash',
                    style: TextStyle(decoration: TextDecoration.underline),
                  ),
                ),
              ),
            ),
            if (!widget.job.isPendingCollection) ...[
              const SizedBox(height: AppSpacing.xs),
              FpButton(
                automationId: 'partner_final_otp_leave_unpaid_btn',
                label: 'Leave, payment pending',
                variant: FpButtonVariant.ghost,
                onPressed: _isBusy ? null : _leaveUnpaid,
              ),
            ],
          ],

          const SizedBox(height: AppSpacing.xl),
          if (widget.job.priceRevisionNote?.isNotEmpty ?? false) ...[
            FpCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Reason for the additional charge',
                    style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                          color: AppColors.textSecondary,
                        ),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  if (widget.job.priceRevisionDescription?.isNotEmpty ?? false)
                    Text(widget.job.priceRevisionDescription!),
                  Text(widget.job.priceRevisionNote!),
                ],
              ),
            ),
            const SizedBox(height: AppSpacing.base),
          ],
          FpCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  widget.job.bookingNumber,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const SizedBox(height: 4),
                Text(
                  widget.job.subService.name,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.base),
          JobInfoSections(job: widget.job),
        ],
      ),
    );
  }
}
