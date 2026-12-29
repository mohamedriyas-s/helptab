import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/config/theme/app_colors.dart';
import '../../../../core/config/theme/app_spacing.dart';
import '../../../../core/widgets/automation_id.dart';
import '../../../../core/widgets/fixhub_card.dart';
import '../../data/models/video_upload_job.dart';
import '../providers/video_upload_provider.dart';

/// Shows how far the video of a booking is. Empty when no video is on its way.
class VideoUploadCard extends ConsumerWidget {
  const VideoUploadCard({super.key, required this.bookingId});

  final String bookingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final job = ref.watch(videoUploadProvider.select((jobs) => jobs[bookingId]));
    if (job == null) return const SizedBox.shrink();
    final uploads = ref.read(videoUploadProvider.notifier);

    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.md),
      child: FixHubCard(
        borderColor: job.isFailed ? AppColors.error : null,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(job.label, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: AppSpacing.xs),
            if (job.isFailed)
              Row(
                children: [
                  AutomationId(
                    id: 'customer_video_retry_btn',
                    child: TextButton(
                      onPressed: () => uploads.retry(bookingId),
                      child: const Text('Try Again'),
                    ),
                  ),
                  AutomationId(
                    id: 'customer_video_remove_btn',
                    child: TextButton(
                      onPressed: () => uploads.remove(bookingId),
                      child: const Text(
                        'Remove Video',
                        style: TextStyle(color: AppColors.error),
                      ),
                    ),
                  ),
                ],
              )
            else ...[
              LinearProgressIndicator(
                value: job.step == VideoUploadStep.uploading && job.progress > 0
                    ? job.progress
                    : null,
                backgroundColor: AppColors.surface,
                color: AppColors.buttonPrimary,
                minHeight: 6,
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                'You can leave this page or minimise the app.',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: AppColors.textSecondary,
                    ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
