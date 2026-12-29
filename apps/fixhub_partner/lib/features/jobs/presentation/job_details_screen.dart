import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:geolocator/geolocator.dart';
import '../../../core/config/theme/app_colors.dart';
import '../../../core/config/theme/app_spacing.dart';
import '../../../core/config/theme/app_radius.dart';
import '../../../core/widgets/fp_app_bar.dart';
import '../../../core/widgets/fp_button.dart';
import '../../../core/widgets/fp_card.dart';
import '../../../core/widgets/fp_skeleton.dart';
import '../../../core/widgets/fp_offline_banner.dart';
import '../../../core/widgets/fp_status_chip.dart';
import '../../../core/widgets/fp_swipe_slider.dart';
import '../../../core/services/tracking_socket_service.dart';
import '../../../core/storage/local_storage.dart';
import '../domain/job_models.dart';
import 'enroute_provider.dart';
import 'final_amount_sheet.dart';
import 'final_otp_verification_view.dart';
import 'job_info_sections.dart';
import 'job_provider.dart';
import 'price_revision_sheet.dart';
import 'verify_otp_sheet.dart';

String _fmtAmt(double amount) =>
    amount == amount.roundToDouble() ? amount.toStringAsFixed(0) : amount.toStringAsFixed(2);

class JobDetailsScreen extends ConsumerWidget {
  final String jobId;

  const JobDetailsScreen({super.key, required this.jobId});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final jobAsync = ref.watch(jobDetailsProvider(jobId));

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: FpSurfaceAppBar(title: 'Job Details'),
      body: jobAsync.when(
        // Keep the job on screen when a later reload fails (no network)
        skipError: true,
        loading: () => const Center(child: FpPageLoader()),
        error: (e, _) => FpErrorState(
          message: 'Could not load job details',
          onRetry: () => ref.invalidate(jobDetailsProvider(jobId)),
        ),
        data: (job) {
          if (job.isAwaitingVerification || job.isPendingCollection) {
            return FinalOtpVerificationView(job: job);
          }
          return _JobDetailsBody(
            key: ValueKey('${job.id}_${job.status}'),
            job: job,
          );
        },
      ),
    );
  }
}

class _JobDetailsBody extends ConsumerStatefulWidget {
  final Job job;

  const _JobDetailsBody({super.key, required this.job});

  @override
  ConsumerState<_JobDetailsBody> createState() => _JobDetailsBodyState();
}

class _JobDetailsBodyState extends ConsumerState<_JobDetailsBody> {
  bool _isUpdating = false;
  Timer? _statusPollTimer;
  StreamSubscription<Map<String, dynamic>>? _statusSub;
  TrackingSocketService? _socketService;

  @override
  void initState() {
    super.initState();
    _initSocket();
    _checkStatusPoll();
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
        ref.invalidate(jobDetailsProvider(widget.job.id));
        ref.invalidate(activeJobProvider);
      }
    });
  }

  @override
  void didUpdateWidget(covariant _JobDetailsBody oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.job.status != widget.job.status) {
      _checkStatusPoll();
    }
  }

  @override
  void dispose() {
    _statusPollTimer?.cancel();
    _statusSub?.cancel();
    _socketService?.leaveBooking(widget.job.id);
    super.dispose();
  }

  void _checkStatusPoll() {
    if (widget.job.status == 'PRICE_REVISION_PENDING') {
      _statusPollTimer ??= Timer.periodic(const Duration(seconds: 4), (_) {
        if (!mounted) return;
        ref.invalidate(jobDetailsProvider(widget.job.id));
        ref.invalidate(activeJobProvider);
      });
    } else {
      _statusPollTimer?.cancel();
      _statusPollTimer = null;
    }
  }

  Widget _buildDelayBadge(String severity, {String? elapsed}) {
    Color color;
    Color textColor;
    String label;

    switch (severity) {
      case 'WHITE':
        color = Colors.white;
        textColor = AppColors.textPrimary;
        label = elapsed != null ? 'Today ($elapsed)' : 'Today';
      case 'YELLOW':
        color = const Color(0xFFFEF3C7);
        textColor = const Color(0xFFD97706);
        label = elapsed != null ? '$elapsed delay' : '2-5d';
      case 'RED':
      default:
        color = const Color(0xFFFEE2E2);
        textColor = const Color(0xFFDC2626);
        label = elapsed != null ? '$elapsed delay' : '> 1w';
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(
          color: severity == 'WHITE' ? AppColors.border : textColor.withValues(alpha: 0.5),
          width: 1,
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(
              color: textColor,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 4),
          Text(
            label,
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w700,
              color: textColor,
            ),
          ),
        ],
      ),
    );
  }

  String get _nextStatus {
    return switch (widget.job.status) {
      'ASSIGNED' => 'ACCEPTED',
      'ACCEPTED' => 'EN_ROUTE',
      'EN_ROUTE' => 'ARRIVED',
      'ARRIVED' => 'IN_PROGRESS',
      'IN_PROGRESS' => 'COMPLETED',
      'PRICE_REVISION_PENDING' => '', // Cannot transition — waiting for customer
      _ => '',
    };
  }

  String get _nextStatusLabel {
    return switch (widget.job.status) {
      'ASSIGNED' => 'Accept Job',
      'ACCEPTED' => '🗺 Start En Route',
      'EN_ROUTE' => '📍 Mark Arrived',
      'ARRIVED' => '🔧 Start Work',
      'IN_PROGRESS' => '✅ Complete Job',
      'PRICE_REVISION_PENDING' => '⏳ Waiting for Customer...',
      _ => '',
    };
  }

  bool get _isPriceRevisionPending => widget.job.status == 'PRICE_REVISION_PENDING';

  Future<void> _updateStatus() async {
    final nextStatus = _nextStatus;
    if (nextStatus.isEmpty) return;
    final jobId = widget.job.id;

    if (nextStatus == 'IN_PROGRESS') {
      final verified = await showVerifyOtpSheet(context, widget.job);
      if (verified == true && mounted) {
        ref.invalidate(jobDetailsProvider(widget.job.id));
        try {
          await ref.read(jobDetailsProvider(widget.job.id).future);
        } catch (_) {}
      }
      return;
    }

    if (nextStatus == 'COMPLETED') {
      final confirm = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Complete Job?'),
          content: const Text(
            'Mark this job as completed? This cannot be undone.',
          ),
          actions: [
            Semantics(
              identifier: 'partner_job_complete_cancel_btn',
              child: TextButton(
                key: const ValueKey('partner_job_complete_cancel_btn'),
                onPressed: () => Navigator.pop(c, false),
                child: const Text('Cancel'),
              ),
            ),
            Semantics(
              identifier: 'partner_job_complete_confirm_btn',
              child: ElevatedButton(
                key: const ValueKey('partner_job_complete_confirm_btn'),
                onPressed: () => Navigator.pop(c, true),
                style: ElevatedButton.styleFrom(backgroundColor: AppColors.success),
                child: const Text('Complete'),
              ),
            ),
          ],
        ),
      );
      if (confirm != true || !mounted) return;
    }

    setState(() => _isUpdating = true);
    final router = GoRouter.of(context);

    double? lat, lng;
    if (nextStatus == 'EN_ROUTE' || nextStatus == 'ARRIVED') {
      try {
        final perm = await Geolocator.checkPermission();
        if (perm == LocationPermission.whileInUse ||
            perm == LocationPermission.always) {
          final pos = await Geolocator.getCurrentPosition(
            locationSettings: const LocationSettings(
              accuracy: LocationAccuracy.high,
            ),
          );
          lat = pos.latitude;
          lng = pos.longitude;
        }
      } catch (_) {}
    }

    try {
      await ref.read(activeJobProvider.notifier).updateStatus(
            widget.job.id,
            nextStatus,
            latitude: lat,
            longitude: lng,
          );
      if (mounted && nextStatus == 'COMPLETED') {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Job completed successfully!'),
            backgroundColor: AppColors.success,
          ),
        );
        context.pop();
      } else if (nextStatus == 'EN_ROUTE') {
        // Navigate to the en-route screen for live tracking + navigation.
        // The reloaded job can replace this widget first, so do not ask for mounted.
        router.push('/job-enroute/$jobId');
      } else if (mounted) {
        ref.invalidate(jobDetailsProvider(widget.job.id));
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(
                  'Status updated to ${nextStatus.replaceAll('_', ' ')}')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Failed to update status. Please try again.'),
            backgroundColor: AppColors.error,
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isUpdating = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final job = widget.job;
    final hasAction = _nextStatus.isNotEmpty;
    final isInProgress = job.status == 'IN_PROGRESS';
    final isPendingRevision = _isPriceRevisionPending;

    return Column(
      children: [
        Expanded(
          child: RefreshIndicator(
            onRefresh: () async {
              ref.invalidate(jobDetailsProvider(widget.job.id));
              try {
                await ref.read(jobDetailsProvider(widget.job.id).future);
              } catch (_) {}
            },
            child: SingleChildScrollView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(AppSpacing.screenPadding),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                // ── Header ───────────────────────────────────────
                FpCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  job.bookingNumber,
                                  style: Theme.of(context).textTheme.bodySmall
                                      ?.copyWith(letterSpacing: 0.5),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  job.subService.name,
                                  style: Theme.of(context)
                                      .textTheme
                                      .headlineSmall
                                      ?.copyWith(fontWeight: FontWeight.w700),
                                ),
                                if (job.subService.categoryName != null)
                                  Text(
                                    job.subService.categoryName!,
                                    style: Theme.of(
                                      context,
                                    ).textTheme.bodyMedium,
                                  ),
                              ],
                            ),
                          ),
                          FpStatusChip(
                            status: FpStatusChip.fromString(job.status),
                          ),
                        ],
                      ),
                      const SizedBox(height: AppSpacing.md),
                      const Divider(color: AppColors.divider, height: 1),
                      const SizedBox(height: AppSpacing.md),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'Total',
                            style: Theme.of(context).textTheme.bodyMedium,
                          ),
                          Text(
                            '₹${_fmtAmt(job.totalAmount)}',
                            style: Theme.of(context).textTheme.headlineMedium
                                ?.copyWith(
                                  color: AppColors.primary,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),

                const SizedBox(height: AppSpacing.base),

                // ── Price Revision Pending Banner ─────────────────
                if (isPendingRevision && job.revisedAmount != null) ...[
                  FpCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(8),
                              decoration: BoxDecoration(
                                color: AppColors.warning.withValues(alpha: 0.1),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: const Icon(
                                Icons.hourglass_top_rounded,
                                color: AppColors.warning,
                                size: 20,
                              ),
                            ),
                            const SizedBox(width: AppSpacing.md),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Additional Charge Approval Pending',
                                    style: Theme.of(context).textTheme.titleSmall?.copyWith(
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    'Waiting for customer confirmation',
                                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                                      color: AppColors.textSecondary,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: AppSpacing.md),
                        Container(
                          padding: const EdgeInsets.all(AppSpacing.md),
                          decoration: BoxDecoration(
                            color: AppColors.surface,
                            borderRadius: BorderRadius.circular(AppRadius.sm),
                          ),
                          child: Column(
                            children: [
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  const Text('Base Service Price', style: TextStyle(color: AppColors.textSecondary, fontSize: 13)),
                                  Text('₹${_fmtAmt(job.baseServicePrice)}', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                                ],
                              ),
                              if (job.platformFee > 0) ...[
                                const SizedBox(height: 4),
                                Row(
                                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                  children: [
                                    const Text('Platform Fee', style: TextStyle(color: AppColors.textSecondary, fontSize: 13)),
                                    Text('₹${_fmtAmt(job.platformFee)}', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                                  ],
                                ),
                              ],
                              const SizedBox(height: 4),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  const Text('Additional Charges', style: TextStyle(color: AppColors.warning, fontSize: 13, fontWeight: FontWeight.w500)),
                                  Text(
                                    '+ ₹${_fmtAmt((job.additionalAmount ?? (job.revisedAmount! - job.totalAmount)).clamp(0, double.infinity).toDouble())}',
                                    style: const TextStyle(color: AppColors.warning, fontWeight: FontWeight.w700, fontSize: 13),
                                  ),
                                ],
                              ),
                              const Divider(height: 12, color: AppColors.divider),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  const Text('Final Payable Amount', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                                  Text('₹${_fmtAmt(job.revisedAmount!)}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                                ],
                              ),
                            ],
                          ),
                        ),
                        if (job.priceRevisionDescription != null && job.priceRevisionDescription!.isNotEmpty) ...[
                          const SizedBox(height: AppSpacing.sm),
                          Text(
                            'Item/Work: ${job.priceRevisionDescription}',
                            style: Theme.of(context).textTheme.bodySmall?.copyWith(
                              fontWeight: FontWeight.w600,
                              color: AppColors.textPrimary,
                            ),
                          ),
                        ],
                        if (job.priceRevisionNote != null && job.priceRevisionNote!.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(
                            'Reason: ${job.priceRevisionNote}',
                            style: Theme.of(context).textTheme.bodySmall?.copyWith(
                              color: AppColors.textSecondary,
                              fontStyle: FontStyle.italic,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.base),
                ],

                // ── Additional Charge Approved Banner ─────────────
                if (job.status == 'IN_PROGRESS' && job.customerConsentAt != null) ...[
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(AppSpacing.md),
                    decoration: BoxDecoration(
                      color: AppColors.successLight,
                      borderRadius: AppRadius.card,
                      border: Border.all(color: AppColors.success.withValues(alpha: 0.3)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(6),
                              decoration: const BoxDecoration(
                                color: AppColors.success,
                                shape: BoxShape.circle,
                              ),
                              child: const Icon(
                                Icons.check_rounded,
                                color: Colors.white,
                                size: 16,
                              ),
                            ),
                            const SizedBox(width: AppSpacing.md),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Text(
                                    'Additional Charge Approved ✅',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 13,
                                      color: AppColors.success,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    'Customer approved additional charges. Revised total is ₹${_fmtAmt(job.effectiveAmount)}. You may proceed with the work.',
                                    style: const TextStyle(
                                      fontSize: 12,
                                      color: AppColors.textSecondary,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        if (job.delaySeverity != null) ...[
                          const SizedBox(height: AppSpacing.sm),
                          const Divider(height: 1),
                          const SizedBox(height: AppSpacing.sm),
                          Row(
                            children: [
                              const Icon(
                                Icons.timer_outlined,
                                size: 14,
                                color: AppColors.textSecondary,
                              ),
                              const SizedBox(width: 4),
                              Text(
                                'Delay tracking: ${job.delayElapsedText ?? "Active"}',
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: AppColors.textSecondary,
                                ),
                              ),
                              const Spacer(),
                              _buildDelayBadge(job.delaySeverity!, elapsed: job.delayElapsedText),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.base),
                ],

                JobInfoSections(job: job),

                const SizedBox(height: 80),
              ],
            ),
          ),
        ),
      ),

        // ── Action Bar ──────────────────────────────────────────
        if (hasAction || isPendingRevision)
          Container(
            padding: const EdgeInsets.fromLTRB(
              AppSpacing.screenPadding,
              AppSpacing.md,
              AppSpacing.screenPadding,
              AppSpacing.bottomSafePad,
            ),
            decoration: const BoxDecoration(
              color: AppColors.surface,
              border: Border(top: BorderSide(color: AppColors.border)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // Additional charge button (only once per job when IN_PROGRESS)
                if (isInProgress && !job.hasRaisedExtraCharge) ...[
                  FpButton(
                    automationId: 'partner_job_request_extra_charge_btn',
                    label: '💰 Request Additional Charge',
                    variant: FpButtonVariant.secondary,
                    onPressed: () => showAdditionalChargeSheet(context, job),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                ],

                // Main CTA
                Row(
                  children: [
                    if (isInProgress)
                      Expanded(
                        child: FpSwipeSlider(
                          automationId: 'partner_job_complete_slider',
                          label: 'Slide to Complete Job',
                          isEnabled: !_isUpdating,
                          onComplete: () {
                            FinalAmountSheet.show(
                              context: context,
                              job: job,
                              onFinalized: () {
                                ref.invalidate(jobDetailsProvider(job.id));
                              },
                            );
                          },
                        ),
                      )
                    else if (hasAction)
                      Expanded(
                        child: FpButton(
                          automationId: 'partner_job_next_status_btn',
                          label: _nextStatusLabel,
                          isLoading: _isUpdating,
                          onPressed: _updateStatus,
                        ),
                      )
                    else if (isPendingRevision)
                      Expanded(
                        child: FpButton(
                          automationId: 'partner_job_next_status_disabled_btn',
                          label: _nextStatusLabel,
                          onPressed: null, // Disabled — waiting for customer
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
      ],
    );
  }
}
