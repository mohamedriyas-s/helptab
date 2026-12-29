import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../../core/config/theme/app_colors.dart';
import '../../../../core/config/theme/app_spacing.dart';
import '../../../../core/utils/json_utils.dart';
import '../../../../core/widgets/fixhub_card.dart';
import '../../../../core/widgets/fixhub_snackbar.dart';

/// Opens the phone's dialer with the number of the technician.
Future<void> callTechnician(BuildContext context, String phone) async {
  final isOpened =
      await launchUrl(Uri(scheme: 'tel', path: phone)).catchError((_) => false);
  if (!isOpened && context.mounted) {
    FixHubSnackbar.error(context, 'Could not open the dialer. The number is $phone.');
  }
}

/// "★ 4.8 (12 jobs)", or "New" while there is no rating yet.
class TechnicianRating extends StatelessWidget {
  const TechnicianRating({super.key, required this.technician});

  final Map<String, dynamic> technician;

  @override
  Widget build(BuildContext context) {
    final rating = parseAmount(technician['rating']);
    final jobs = technician['totalJobs'] ?? 0;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.star_rounded, color: AppColors.warning, size: 16),
        const SizedBox(width: 4),
        Text(
          '${rating > 0 ? rating.toStringAsFixed(1) : 'New'} ($jobs ${jobs == 1 ? 'job' : 'jobs'})',
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: AppColors.textSecondary,
                fontWeight: FontWeight.w500,
              ),
        ),
      ],
    );
  }
}

class TechnicianContactCard extends StatelessWidget {
  const TechnicianContactCard({
    super.key,
    required this.technicianData,
  });

  final Map<String, dynamic>? technicianData;

  @override
  Widget build(BuildContext context) {
    if (technicianData == null) return const SizedBox.shrink();

    final user = technicianData!['user'] as Map<String, dynamic>?;
    final name = user?['name'] ?? 'Technician';
    final phone = user?['phone']?.toString() ?? '';

    return FixHubCard(
      padding: const EdgeInsets.all(AppSpacing.cardPadding),
      child: Row(
        children: [
          Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              color: AppColors.surface,
              shape: BoxShape.circle,
              border: Border.all(color: AppColors.border),
            ),
            child: const Icon(Icons.person, color: AppColors.textSecondary, size: 32),
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  name,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 4),
                TechnicianRating(technician: technicianData!),
                const SizedBox(height: 4),
                Text(
                  'Expert • Background Verified',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary,
                      ),
                ),
              ],
            ),
          ),
          if (phone.isNotEmpty) Container(
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AppColors.border),
            ),
            child: Semantics(
              identifier: 'customer_technician_call_btn',
              child: IconButton(
                key: const ValueKey('customer_technician_call_btn'),
                icon: const Icon(Icons.call_rounded, color: AppColors.textPrimary),
              onPressed: () => callTechnician(context, phone),
            ),
            ),
          ),
        ],
      ),
    );
  }
}
