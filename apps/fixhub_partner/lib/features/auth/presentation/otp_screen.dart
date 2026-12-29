import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:pinput/pinput.dart';
import '../../../core/config/theme/app_colors.dart';
import '../../../core/config/theme/app_spacing.dart';
import '../../../core/config/theme/app_radius.dart';
import '../../../core/error/error_message.dart';
import '../../../core/widgets/fp_button.dart';
import '../presentation/auth_provider.dart';
import '../domain/auth_state.dart';
import '../../profile/data/profile_repository.dart';

class OtpScreen extends ConsumerStatefulWidget {
  final String email;
  final String? devOtp;
  final int cooldownSeconds;
  final int expiresInSeconds;

  const OtpScreen({
    super.key,
    required this.email,
    this.devOtp,
    this.cooldownSeconds = 60,
    this.expiresInSeconds = 300,
  });

  @override
  ConsumerState<OtpScreen> createState() => _OtpScreenState();
}

class _OtpScreenState extends ConsumerState<OtpScreen> {
  final _otpController = TextEditingController();
  final _focusNode = FocusNode();
  bool _isVerifying = false;
  bool _isResending = false;
  String? _errorMessage;
  int _countdown = 60;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _startCountdown(widget.cooldownSeconds);
    // Auto-fill dev OTP after the first frame is rendered
    if (widget.devOtp != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _otpController.text.isEmpty) {
          _otpController.text = widget.devOtp!;
        }
      });
    }
  }

  void _startCountdown([int? seconds]) {
    _countdown = seconds ?? widget.cooldownSeconds;
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (_countdown <= 0) {
        timer.cancel();
      } else {
        if (mounted) setState(() => _countdown--);
      }
    });
  }

  @override
  void dispose() {
    _otpController.dispose();
    _focusNode.dispose();
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _verify() async {
    if (_isVerifying) return;
    if (widget.email.trim().isEmpty) {
      setState(() {
        _errorMessage = 'Email address is missing. Please go back and try again.';
      });
      return;
    }

    final otp = _otpController.text.trim();
    if (otp.length != 6) {
      setState(() => _errorMessage = 'Please enter the 6-digit OTP');
      return;
    }

    setState(() {
      _isVerifying = true;
      _errorMessage = null;
    });

    try {
      await ref.read(authProvider.notifier).verifyOtp(widget.email, otp);
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = otpErrorMessage(e);
          _otpController.clear();
        });
      }
    } finally {
      if (mounted) {
        setState(() => _isVerifying = false);
      }
    }
  }

  Future<void> _resend() async {
    if (widget.email.trim().isEmpty) {
      setState(() {
        _errorMessage = 'Email address is missing. Please go back and try again.';
      });
      return;
    }
    setState(() {
      _isResending = true;
      _errorMessage = null;
    });
    try {
      final res = await ref.read(authProvider.notifier).sendOtp(widget.email);
      final cooldown = (res['cooldownSeconds'] as num?)?.toInt() ?? widget.cooldownSeconds;
      _startCountdown(cooldown);
      if (mounted) {
        final devOtp = res['devOtp'] as String?;
        if (devOtp != null && devOtp.isNotEmpty) {
          _otpController.text = devOtp;
        }
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('OTP sent successfully')),
        );
      }
    } catch (e) {
      if (mounted) setState(() => _errorMessage = 'Failed to resend OTP. Try again.');
    } finally {
      if (mounted) setState(() => _isResending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<AuthState>(authProvider, (_, state) async {
      if (!mounted) return;
      if (state is AuthAuthenticated) {
        // Route to setup wizard if profile is not complete (first-time login)
        try {
          final profile =
              await ref.read(profileRepositoryProvider).getProfile();
          if (!mounted) return;
          if (profile.isProfileComplete) {
            context.go('/dashboard');
          } else {
            context.go('/setup');
          }
        } catch (_) {
          if (mounted) context.go('/dashboard');
        }
      }
    });

    final defaultPinTheme = PinTheme(
      width: 56,
      height: 64,
      textStyle: const TextStyle(
        fontSize: 22,
        fontWeight: FontWeight.w700,
        color: AppColors.textPrimary,
      ),
      decoration: BoxDecoration(
        color: AppColors.surface,
        border: Border.all(color: AppColors.border, width: 1.5),
        borderRadius: BorderRadius.circular(AppRadius.sm),
      ),
    );

    final focusedPinTheme = defaultPinTheme.copyWith(
      decoration: defaultPinTheme.decoration!.copyWith(
        border: Border.all(color: AppColors.primary, width: 2),
      ),
    );

    final errorPinTheme = defaultPinTheme.copyWith(
      decoration: defaultPinTheme.decoration!.copyWith(
        border: Border.all(color: AppColors.error, width: 1.5),
      ),
    );

    // Going back after the login is accepted would skip the choice above
    final isLoggedIn = ref.watch(authProvider) is AuthAuthenticated;

    return PopScope(
      canPop: !_isVerifying && !isLoggedIn,
      child: Scaffold(
      backgroundColor: AppColors.background,
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(AppSpacing.screenPadding),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const SizedBox(height: AppSpacing.lg),

              // Back button
              Semantics(
                identifier: 'partner_otp_back_btn',
                child: IconButton(
                  key: const ValueKey('partner_otp_back_btn'),
                  onPressed: () => context.pop(),
                  icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 20),
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(),
                ),
              ),
              const SizedBox(height: AppSpacing.xl),

              Text(
                'Enter OTP',
                style: Theme.of(context).textTheme.displayMedium,
              ),
              const SizedBox(height: AppSpacing.sm),
              Text.rich(
                TextSpan(
                  text: 'We\'ve sent a 6-digit code to\n',
                  style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                    color: AppColors.textSecondary,
                  ),
                  children: [
                    TextSpan(
                      text: widget.email.isNotEmpty
                          ? widget.email
                          : 'your email address',
                      style: const TextStyle(
                        fontWeight: FontWeight.w600,
                        color: AppColors.textPrimary,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                'Code expires in ${(widget.expiresInSeconds / 60).ceil()} minutes',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: AppColors.textSecondary,
                ),
              ),

              // ── Dev-mode OTP banner ──────────────────────────────
              if (widget.devOtp != null) ...[
                const SizedBox(height: AppSpacing.md),
                Container(
                  padding: const EdgeInsets.all(AppSpacing.sm),
                  decoration: BoxDecoration(
                    color: AppColors.warning.withValues(alpha: 0.1),
                    borderRadius: AppRadius.chip,
                    border: Border.all(color: AppColors.warning),
                  ),
                  child: Row(
                    children: [
                      const Icon(
                        Icons.bug_report_outlined,
                        color: AppColors.warning,
                        size: 20,
                      ),
                      const SizedBox(width: AppSpacing.sm),
                      Expanded(
                        child: Text(
                          'Dev Mode: Your OTP is ${widget.devOtp}',
                          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                                color: AppColors.warning,
                                fontWeight: FontWeight.bold,
                              ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              const SizedBox(height: AppSpacing.xxxl),

              // OTP Pinput
              Center(
                child: Semantics(
                  identifier: 'partner_otp_input',
                  child: Pinput(
                    key: const ValueKey('partner_otp_input'),
                    controller: _otpController,
                    focusNode: _focusNode,
                    length: 6,
                    defaultPinTheme: defaultPinTheme,
                    focusedPinTheme: focusedPinTheme,
                    errorPinTheme: errorPinTheme,
                    hapticFeedbackType: HapticFeedbackType.lightImpact,
                    onCompleted: (_) => _verify(),
                    keyboardType: TextInputType.number,
                    autofocus: true,
                    closeKeyboardWhenCompleted: false,
                  ),
                ),
              ),

              const SizedBox(height: AppSpacing.xl),

              // Error message
              if (_errorMessage != null)
                Container(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  decoration: BoxDecoration(
                    color: AppColors.errorLight,
                    borderRadius: AppRadius.chip,
                    border: Border.all(
                      color: AppColors.error.withValues(alpha: 0.3),
                    ),
                  ),
                  child: Row(
                    children: [
                      const Icon(
                        Icons.error_outline_rounded,
                        size: 16,
                        color: AppColors.error,
                      ),
                      const SizedBox(width: AppSpacing.sm),
                      Expanded(
                        child: Text(
                          _errorMessage!,
                          style: const TextStyle(
                            fontSize: 13,
                            color: AppColors.error,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),

              const SizedBox(height: AppSpacing.xl),

              // Verify button — reacts to controller length via ListenableBuilder
              ListenableBuilder(
                listenable: _otpController,
                builder: (context, _) => FpButton(
                  automationId: 'partner_otp_verify_btn',
                  label: 'Verify OTP',
                  isLoading: _isVerifying,
                  onPressed: _otpController.text.length == 6 ? _verify : null,
                ),
              ),

              const SizedBox(height: AppSpacing.xl),

              // Resend countdown / button
              Center(
                child: _countdown > 0
                    ? Text.rich(
                        TextSpan(
                          text: 'Resend OTP in ',
                          style: Theme.of(context).textTheme.bodyMedium,
                          children: [
                            TextSpan(
                              text: '${_countdown}s',
                              style: const TextStyle(
                                fontWeight: FontWeight.w700,
                                color: AppColors.textPrimary,
                              ),
                            ),
                          ],
                        ),
                      )
                    : Semantics(
                        identifier: 'partner_otp_resend_btn',
                        child: TextButton(
                          key: const ValueKey('partner_otp_resend_btn'),
                          onPressed: _isResending ? null : _resend,
                          child: _isResending
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : const Text('Resend OTP'),
                        ),
                      ),
              ),
            ],
          ),
        ),
      ),
      ),
    );
  }
}
