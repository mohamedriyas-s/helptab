import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../../core/config/theme/app_colors.dart';
import '../../../../core/config/theme/app_spacing.dart';
import '../../../../core/router/route_names.dart';
import '../../../../core/widgets/automation_id.dart';
import '../../../../core/widgets/fixhub_button.dart';
import '../../../../core/widgets/fixhub_snackbar.dart';
import '../providers/auth_provider.dart';

/// Login screen — email address entry.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _emailController = TextEditingController();
  late final TapGestureRecognizer _termsRecognizer;
  late final TapGestureRecognizer _privacyRecognizer;
  bool _isValid = false;

  @override
  void initState() {
    super.initState();
    _termsRecognizer = TapGestureRecognizer()
      ..onTap = () => _showLegalSheet(
            title: 'Terms & Conditions',
            body:
                'By using HelpTab, you agree to our standard terms governing '
                'service bookings, payments, and cancellations. All services '
                'are performed by verified independent professionals.',
          );
    _privacyRecognizer = TapGestureRecognizer()
      ..onTap = () => _showLegalSheet(
            title: 'Privacy Policy',
            body:
                'HelpTab values your privacy. We collect only necessary '
                'details such as contact info and service addresses to fulfill '
                'bookings securely and never sell your personal information.',
          );
  }

  @override
  void dispose() {
    _termsRecognizer.dispose();
    _privacyRecognizer.dispose();
    _emailController.dispose();
    super.dispose();
  }

  void _showLegalSheet({required String title, required String body}) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.elevatedSurface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.screenPadding,
            AppSpacing.md,
            AppSpacing.screenPadding,
            AppSpacing.bottomSafePadding,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: AppColors.border,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.lg),
              Text(
                title,
                style: Theme.of(ctx).textTheme.titleLarge?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: AppColors.textPrimary,
                    ),
              ),
              const SizedBox(height: AppSpacing.md),
              Text(
                body,
                style: Theme.of(ctx).textTheme.bodyMedium?.copyWith(
                      color: AppColors.textSecondary,
                      height: 1.5,
                    ),
              ),
              const SizedBox(height: AppSpacing.xl),
              FixHubButton(
                automationId: 'customer_login_legal_close_btn',
                label: 'Close',
                onPressed: () => Navigator.of(ctx).pop(),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _onEmailChanged(String value) {
    setState(() {
      _isValid = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(value.trim());
    });
  }

  Future<void> _sendOtp() async {
    if (!_isValid) return;

    final email = _emailController.text.trim();
    await ref.read(authProvider.notifier).sendOtp(email);
  }

  @override
  Widget build(BuildContext context) {
    final authState = ref.watch(authProvider);

    // Navigate to OTP screen when OTP is sent
    ref.listen<AuthState>(authProvider, (previous, next) {
      if (ModalRoute.of(context)?.isCurrent == true &&
          previous?.status != AuthStatus.otpSent &&
          next.status == AuthStatus.otpSent) {
        context.push(RouteNames.otp, extra: next.email ?? _emailController.text.trim());
      } else if (next.status == AuthStatus.error && next.errorMessage != null) {
        FixHubSnackbar.error(context, next.errorMessage!);
        ref.read(authProvider.notifier).clearError();
      }
    });

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
      ),
      body: SafeArea(
        child: LayoutBuilder(
          builder: (context, constraints) => SingleChildScrollView(
            padding: const EdgeInsets.all(AppSpacing.screenPadding),
            child: ConstrainedBox(
              constraints: BoxConstraints(
                minHeight: constraints.maxHeight - (AppSpacing.screenPadding * 2),
              ),
              child: IntrinsicHeight(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const SizedBox(height: AppSpacing.md),

                    // Centered Brand Logo + Name
                    Center(
                      child: Column(
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(20),
                            child: Image.asset(
                              'assets/images/app_icon.png',
                              width: 80,
                              height: 80,
                              fit: BoxFit.cover,
                            ),
                          ),
                          const SizedBox(height: AppSpacing.sm),
                          Text(
                            'HelpTab',
                            style: Theme.of(context)
                                .textTheme
                                .headlineMedium
                                ?.copyWith(
                                  color: AppColors.textPrimary,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                        ],
                      ),
                    ),

                    const SizedBox(height: AppSpacing.xxl),

                    // Title
                    Text(
                      'Welcome',
                      style: Theme.of(context).textTheme.displayLarge?.copyWith(
                            color: AppColors.textPrimary,
                            height: 1.2,
                          ),
                    ),

                    const SizedBox(height: AppSpacing.sm),

                    Text(
                      'Login or register to continue',
                      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                            color: AppColors.textSecondary,
                          ),
                    ),

                    const SizedBox(height: AppSpacing.xl),

                    AutomationId(
                      id: 'customer_login_email_input',
                      child: TextField(
                        controller: _emailController,
                        onChanged: _onEmailChanged,
                        keyboardType: TextInputType.emailAddress,
                        autofillHints: const [AutofillHints.email],
                        decoration: InputDecoration(
                          labelText: 'Email address',
                          hintText: 'you@example.com',
                          errorText: _isValid || _emailController.text.trim().isEmpty
                              ? null
                              : 'Enter a valid email address',
                        ),
                      ),
                    ),

                    const Spacer(),
                    const SizedBox(height: AppSpacing.xl),

                    FixHubButton(
                      automationId: 'customer_login_continue_btn',
                      label: 'Continue',
                      onPressed: _isValid ? _sendOtp : null,
                      isLoading: authState.status == AuthStatus.loading,
                    ),

                    const SizedBox(height: AppSpacing.md),

                    // Terms
                    Center(
                      child: Text.rich(
                        TextSpan(
                          text: 'By continuing, you agree to our ',
                          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                                color: AppColors.textDisabled,
                              ),
                          children: [
                            TextSpan(
                              text: 'Terms & Conditions',
                              recognizer: _termsRecognizer,
                              style: const TextStyle(
                                color: AppColors.textPrimary,
                                fontWeight: FontWeight.w600,
                                decoration: TextDecoration.underline,
                              ),
                            ),
                            const TextSpan(text: ' and '),
                            TextSpan(
                              text: 'Privacy Policy',
                              recognizer: _privacyRecognizer,
                              style: const TextStyle(
                                color: AppColors.textPrimary,
                                fontWeight: FontWeight.w600,
                                decoration: TextDecoration.underline,
                              ),
                            ),
                          ],
                        ),
                        textAlign: TextAlign.center,
                      ),
                    ),

                    const SizedBox(height: AppSpacing.bottomSafePadding),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
